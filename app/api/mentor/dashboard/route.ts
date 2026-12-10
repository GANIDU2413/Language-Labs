import { NextResponse } from 'next/server'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import { matchesLabType } from '@/lib/labTypes'
import { resolveLabSessionsOrEmpty } from '@/lib/mentorAccess'
import { toColomboDateString } from '@/lib/schedule'
import {
  canMentorCheckOut,
  evaluateCheckInWindow,
  getCurrentWeekBoundsColombo,
  resolveMentorSessionStatus,
} from '@/lib/sessions'
import type {
  Booking,
  Lab,
  LabType,
  LeaveSessionOverride,
  MentorAttendanceRecord,
  Resource,
  SessionZoomLink,
} from '@/types'

function toMillis(ts: unknown): number | null {
  if (!ts) return null
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return null
}

export interface SerializedMentorSession {
  labId: string
  labName: string
  labTypeName: string | null
  schedule: string
  sessionNumber: number
  weekNumber: number
  dateYmd: string
  startAtMillis: number
  endAtMillis: number
  status: string
  lateMinutes: number
  checkInAtMillis: number | null
  checkOutAtMillis: number | null
  canCheckIn: boolean
  checkInBlockedReason: string | null
  canCheckOut: boolean
  isSubstitute: boolean
  zoomUrl: string | null
  zoomNote: string | null
}

export async function GET(request: Request) {
  try {
    const { uid, db } = await requireMentorOrAdmin(request)
    const now = new Date()
    const todayYmd = toColomboDateString(now)
    const { weekStartYmd, weekEndYmd } = getCurrentWeekBoundsColombo(now)

    const [
      assignedLabsSnap,
      subOverridesSnap,
      ownOverridesSnap,
      attendanceSnap,
      labTypesSnap,
      resourcesSnap,
    ] = await Promise.all([
      db.collection('labs').where('mentorId', '==', uid).get(),
      db
        .collection('leaveSessionOverrides')
        .where('substituteMentorId', '==', uid)
        .get(),
      db
        .collection('leaveSessionOverrides')
        .where('originalMentorId', '==', uid)
        .get(),
      db.collection('mentorAttendance').where('mentorId', '==', uid).get(),
      db.collection('labTypes').get(),
      db.collection('resources').where('isFree', '==', false).get(),
    ])

    const typeNameById = new Map<string, string>()
    for (const d of labTypesSnap.docs) {
      typeNameById.set(d.id, (d.data() as LabType).name)
    }

    const assignedLabs = assignedLabsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<Lab, 'id'>) }) as Lab
    )

    const subOverrides = subOverridesSnap.docs.map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as Omit<LeaveSessionOverride, 'id'>),
        }) as LeaveSessionOverride
    )

    const ownOverrides = ownOverridesSnap.docs.map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as Omit<LeaveSessionOverride, 'id'>),
        }) as LeaveSessionOverride
    )

    // Collect substitute labs not already in assignedLabs
    const assignedLabIds = new Set(assignedLabs.map((l) => l.id))
    const extraLabIds = Array.from(
      new Set(
        subOverrides
          .filter((o) => o.resolution === 'substituted' && !assignedLabIds.has(o.labId))
          .map((o) => o.labId)
      )
    )
    const extraLabSnaps = await Promise.all(
      extraLabIds.map((id) => db.collection('labs').doc(id).get())
    )
    const substituteLabs = extraLabSnaps
      .filter((s) => s.exists)
      .map((s) => ({ id: s.id, ...(s.data() as Omit<Lab, 'id'>) }) as Lab)

    const allRelevantLabIds = Array.from(
      new Set([...assignedLabs, ...substituteLabs].map((l) => l.id))
    )

    // Fetch bookings and Zoom links for relevant labs
    const [bookingsSnaps, zoomSnaps] = await Promise.all([
      Promise.all(
        allRelevantLabIds.map((id) =>
          db
            .collection('bookings')
            .where('labId', '==', id)
            .where('paymentStatus', '==', 'confirmed')
            .get()
        )
      ),
      Promise.all(
        allRelevantLabIds.map((id) =>
          db.collection('sessionZoomLinks').where('labId', '==', id).get()
        )
      ),
    ])

    const studentsByLab = new Map<
      string,
      { studentId: string; studentName: string; studentEmail: string; seatNumber: number }[]
    >()
    bookingsSnaps.forEach((snap, idx) => {
      const labId = allRelevantLabIds[idx]
      const list = snap.docs
        .map((d) => {
          const b = d.data() as Booking
          return {
            studentId: b.studentId,
            studentName: b.studentName,
            studentEmail: b.studentEmail,
            seatNumber: b.seatNumber,
          }
        })
        .sort((a, b) => a.seatNumber - b.seatNumber)
      studentsByLab.set(labId, list)
    })

    const zoomByLabAndDate = new Map<string, SessionZoomLink>()
    for (const snap of zoomSnaps) {
      for (const d of snap.docs) {
        const z = { id: d.id, ...(d.data() as Omit<SessionZoomLink, 'id'>) }
        zoomByLabAndDate.set(`${z.labId}_${z.sessionDate}`, z)
      }
    }

    const attendanceByKey = new Map<string, MentorAttendanceRecord>()
    for (const d of attendanceSnap.docs) {
      const rec = {
        id: d.id,
        ...(d.data() as Omit<MentorAttendanceRecord, 'id'>),
      }
      attendanceByKey.set(`${rec.labId}_${rec.sessionDate}`, rec)
    }

    const overrideByLabAndDate = new Map<string, LeaveSessionOverride>()
    for (const o of [...ownOverrides, ...subOverrides]) {
      overrideByLabAndDate.set(`${o.labId}_${o.sessionDate}`, o)
    }

    const allResources = resourcesSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<Resource, 'id'>) }) as Resource
    )

    const todayNotices: SerializedMentorSession[] = []
    const thisWeekSessions: SerializedMentorSession[] = []
    const checkInHistory: SerializedMentorSession[] = []

    const buildSessionEntry = (
      lab: Lab,
      session: {
        sessionNumber: number
        weekNumber: number
        dateYmd: string
        startAt: Date
        endAt: Date
      },
      isSubstitute: boolean
    ): SerializedMentorSession => {
      const key = `${lab.id}_${session.dateYmd}`
      const att = attendanceByKey.get(key)
      const override = overrideByLabAndDate.get(key)
      const zoom = zoomByLabAndDate.get(key)

      const overrideResolution =
        override?.resolution === 'not_held'
          ? 'not_held'
          : override?.resolution === 'substituted'
            ? 'substituted'
            : null

      const status = resolveMentorSessionStatus({
        sessionStartAt: session.startAt,
        sessionEndAt: session.endAt,
        now,
        checkInRecord: att ? { status: att.status } : null,
        overrideResolution,
        isSubstituteViewing: isSubstitute,
      })

      const isToday = session.dateYmd === todayYmd
      const window = evaluateCheckInWindow(session.startAt, session.endAt, now)

      let checkInBlockedReason: string | null = null
      let canCheckIn = false

      if (lab.status === 'completed') {
        checkInBlockedReason = 'Lab completed'
      } else if (status === 'not_held') {
        checkInBlockedReason = 'Session marked as Not held'
      } else if (status === 'on_leave') {
        checkInBlockedReason = 'You are on approved leave / substituted for this session'
      } else if (att) {
        checkInBlockedReason = null
      } else if (!isToday) {
        checkInBlockedReason =
          session.dateYmd < todayYmd ? 'Session ended' : 'Available on session day'
      } else if (!window.canCheckIn) {
        checkInBlockedReason =
          window.reason === 'too_early'
            ? 'Opens 30 min before start'
            : 'Check-in window closed'
      } else {
        canCheckIn = true
      }

      const canOut =
        lab.status !== 'completed' &&
        status !== 'not_held' &&
        status !== 'on_leave' &&
        canMentorCheckOut({
          sessionDateYmd: session.dateYmd,
          sessionEndAt: session.endAt,
          now,
          hasCheckedIn: Boolean(att?.checkInAt),
          hasCheckedOut: Boolean(att?.checkOutAt),
        })

      return {
        labId: lab.id,
        labName: lab.name,
        labTypeName: lab.labTypeId ? (typeNameById.get(lab.labTypeId) ?? null) : null,
        schedule: lab.schedule,
        sessionNumber: session.sessionNumber,
        weekNumber: session.weekNumber,
        dateYmd: session.dateYmd,
        startAtMillis: session.startAt.getTime(),
        endAtMillis: session.endAt.getTime(),
        status,
        lateMinutes: att?.lateMinutes ?? 0,
        checkInAtMillis: toMillis(att?.checkInAt),
        checkOutAtMillis: toMillis(att?.checkOutAt),
        canCheckIn,
        checkInBlockedReason,
        canCheckOut: canOut,
        isSubstitute,
        zoomUrl: zoom?.zoomUrl ?? null,
        zoomNote: zoom?.note ?? null,
      }
    }

    // 1. Assigned labs
    const myLabs = assignedLabs
      .sort((a, b) => (toMillis(b.startDate) ?? 0) - (toMillis(a.startDate) ?? 0))
      .map((lab) => {
        const { needsReview, sessions } = resolveLabSessionsOrEmpty(lab)
        const serializedSessions: SerializedMentorSession[] = []

        for (const s of sessions) {
          const entry = buildSessionEntry(lab, s, false)
          serializedSessions.push(entry)

          if (lab.status !== 'completed') {
            if (entry.dateYmd === todayYmd) todayNotices.push(entry)
            if (entry.dateYmd >= weekStartYmd && entry.dateYmd <= weekEndYmd) {
              thisWeekSessions.push(entry)
            }
          }
          if (entry.dateYmd <= todayYmd || entry.checkInAtMillis !== null) {
            checkInHistory.push(entry)
          }
        }

        const labResources = allResources
          .filter((r) => {
            const approved =
              !('approvalStatus' in r) ||
              (r as Resource & { approvalStatus?: string }).approvalStatus ===
                'approved'
            if (!approved) return false
            if (Array.isArray(r.scopedLabIds) && r.scopedLabIds.length > 0) {
              if (!r.scopedLabIds.includes(lab.id)) return false
            } else if (r.labId && r.labId !== lab.id) {
              return false
            }
            return matchesLabType(r, lab.labTypeId ?? null)
          })
          .map((r) => ({
            id: r.id,
            title: r.title,
            type: r.type,
            unlockWeek: r.unlockWeek ?? 1,
          }))

        return {
          id: lab.id,
          name: lab.name,
          status: lab.status,
          labTypeId: lab.labTypeId ?? null,
          labTypeName: lab.labTypeId ? (typeNameById.get(lab.labTypeId) ?? null) : null,
          schedule: lab.schedule,
          needsScheduleReview: needsReview,
          startDateMillis: toMillis(lab.startDate) ?? 0,
          totalSessions: lab.totalSessions || 16,
          currentWeek: lab.currentWeek ?? 1,
          weekCompleted: lab.weekCompleted ?? 0,
          modulesCompleted: lab.modulesCompleted ?? [],
          students: studentsByLab.get(lab.id) ?? [],
          resources: labResources,
          sessions: serializedSessions,
        }
      })

    // 2. Substitute sessions (scoped strictly to the substitute dates!)
    const substituteSessions: SerializedMentorSession[] = []
    for (const subLab of substituteLabs) {
      const { needsReview, sessions } = resolveLabSessionsOrEmpty(subLab)
      if (needsReview) continue
      for (const s of sessions) {
        const ov = overrideByLabAndDate.get(`${subLab.id}_${s.dateYmd}`)
        if (
          ov &&
          ov.resolution === 'substituted' &&
          ov.substituteMentorId === uid
        ) {
          const entry = buildSessionEntry(subLab, s, true)
          substituteSessions.push(entry)
          if (subLab.status !== 'completed') {
            if (entry.dateYmd === todayYmd) todayNotices.push(entry)
            if (entry.dateYmd >= weekStartYmd && entry.dateYmd <= weekEndYmd) {
              thisWeekSessions.push(entry)
            }
          }
          if (entry.dateYmd <= todayYmd || entry.checkInAtMillis !== null) {
            checkInHistory.push(entry)
          }
        }
      }
    }

    todayNotices.sort((a, b) => a.startAtMillis - b.startAtMillis)
    thisWeekSessions.sort((a, b) => a.startAtMillis - b.startAtMillis)
    checkInHistory.sort((a, b) => b.startAtMillis - a.startAtMillis)

    return NextResponse.json({
      todayYmd,
      weekStartYmd,
      weekEndYmd,
      todayNotices,
      thisWeekSessions,
      myLabs,
      substituteSessions,
      checkInHistory,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
