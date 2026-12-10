import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import {
  checkMentorLabAccess,
  resolveLabSessionsOrEmpty,
} from '@/lib/mentorAccess'
import { COURSE_MODULES } from '@/lib/utils'
import type {
  AttendanceRecord,
  Booking,
  Lab,
  LeaveSessionOverride,
  User,
} from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const { searchParams } = new URL(request.url)
    const labIdParam = searchParams.get('labId') ?? ''
    const sessionParam = Number(searchParams.get('session') ?? '1')

    // Load accessible labs: all ongoing for admin; own ongoing + substitute sessions for mentor
    const [ongoingSnap, subOverridesSnap] = await Promise.all([
      user.role === 'admin'
        ? db.collection('labs').where('status', '==', 'ongoing').get()
        : db
            .collection('labs')
            .where('mentorId', '==', uid)
            .where('status', '==', 'ongoing')
            .get(),
      db
        .collection('leaveSessionOverrides')
        .where('substituteMentorId', '==', uid)
        .get(),
    ])

    const labsMap = new Map<string, Lab>()
    for (const d of ongoingSnap.docs) {
      labsMap.set(d.id, { id: d.id, ...(d.data() as Omit<Lab, 'id'>) })
    }

    const subDatesByLab = new Map<string, Set<string>>()
    for (const d of subOverridesSnap.docs) {
      const ov = d.data() as LeaveSessionOverride
      if (ov.resolution === 'substituted') {
        if (!subDatesByLab.has(ov.labId)) subDatesByLab.set(ov.labId, new Set())
        subDatesByLab.get(ov.labId)!.add(ov.sessionDate)
      }
    }

    const extraSubLabIds = Array.from(subDatesByLab.keys()).filter(
      (id) => !labsMap.has(id)
    )
    if (extraSubLabIds.length > 0) {
      const extraSnaps = await Promise.all(
        extraSubLabIds.map((id) => db.collection('labs').doc(id).get())
      )
      for (const s of extraSnaps) {
        if (s.exists) {
          const l = { id: s.id, ...(s.data() as Omit<Lab, 'id'>) }
          if (l.status === 'ongoing') {
            labsMap.set(l.id, l)
          }
        }
      }
    }

    const accessibleLabs = Array.from(labsMap.values()).map((lab) => {
      const isFullOwner = user.role === 'admin' || lab.mentorId === uid
      const { sessions } = resolveLabSessionsOrEmpty(lab)
      const allowedDates = subDatesByLab.get(lab.id)
      const allowedSessionNumbers = isFullOwner
        ? Array.from({ length: lab.totalSessions || 16 }, (_, i) => i + 1)
        : sessions
            .filter((s) => allowedDates?.has(s.dateYmd))
            .map((s) => s.sessionNumber)

      return {
        id: lab.id,
        name: lab.name,
        schedule: lab.schedule,
        status: lab.status,
        weekCompleted: lab.weekCompleted ?? 0,
        currentWeek: lab.currentWeek ?? 1,
        modulesCompleted: lab.modulesCompleted ?? [],
        isSubstituteOnly: !isFullOwner,
        allowedSessionNumbers,
      }
    })

    if (!labIdParam) {
      return NextResponse.json({ labs: accessibleLabs })
    }

    const targetLab = labsMap.get(labIdParam)
    if (!targetLab) {
      return NextResponse.json(
        { error: 'Lab not found or you do not have access to it.' },
        { status: 403 }
      )
    }

    const targetMeta = accessibleLabs.find((l) => l.id === labIdParam)!
    const requestedSession =
      Number.isInteger(sessionParam) && sessionParam >= 1 && sessionParam <= 16
        ? sessionParam
        : (targetMeta.allowedSessionNumbers[0] ?? 1)

    if (!targetMeta.allowedSessionNumbers.includes(requestedSession)) {
      return NextResponse.json(
        {
          error:
            'As a substitute mentor, you can only access the session date assigned to you.',
        },
        { status: 403 }
      )
    }

    const [bookingsSnap, attendanceSnap] = await Promise.all([
      db
        .collection('bookings')
        .where('labId', '==', labIdParam)
        .where('paymentStatus', '==', 'confirmed')
        .get(),
      db.collection('attendance').where('labId', '==', labIdParam).get(),
    ])

    const confirmed = bookingsSnap.docs
      .map((d) => d.data() as Booking)
      .sort((a, b) => a.seatNumber - b.seatNumber)

    const userSnaps = await Promise.all(
      confirmed.map((b) => db.collection('users').doc(b.studentId).get())
    )

    const allAttendance = attendanceSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })
    )

    const existingForSession = new Map(
      allAttendance
        .filter((a) => a.sessionNumber === requestedSession)
        .map((a) => [a.studentId, a.present])
    )

    const rows = confirmed.map((booking, i) => ({
      studentId: booking.studentId,
      name: booking.studentName,
      phone: userSnaps[i]?.exists
        ? ((userSnaps[i].data() as User).phone ?? undefined)
        : undefined,
      present: existingForSession.get(booking.studentId) ?? true,
    }))

    const history = allAttendance
      .filter((a) =>
        targetMeta.isSubstituteOnly
          ? targetMeta.allowedSessionNumbers.includes(a.sessionNumber)
          : true
      )
      .map((a) => ({
        id: a.id,
        studentId: a.studentId,
        sessionNumber: a.sessionNumber,
        weekNumber: a.weekNumber,
        present: a.present,
        dateMillis: toMillis(a.date),
      }))
      .sort((a, b) => a.sessionNumber - b.sessionNumber)

    return NextResponse.json({
      labs: accessibleLabs,
      lab: targetMeta,
      session: requestedSession,
      rows,
      history,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

const saveAttendanceSchema = z.object({
  action: z.literal('save_attendance'),
  labId: z.string().min(1),
  sessionNumber: z.number().int().min(1).max(16),
  rows: z.array(
    z.object({
      studentId: z.string().min(1),
      present: z.boolean(),
    })
  ),
})

const markWeekSchema = z.object({
  action: z.literal('mark_week_complete'),
  labId: z.string().min(1),
  week: z.number().int().min(1).max(16),
})

const toggleModuleSchema = z.object({
  action: z.literal('toggle_module'),
  labId: z.string().min(1),
  module: z.enum(COURSE_MODULES),
})

const postSchema = z.discriminatedUnion('action', [
  saveAttendanceSchema,
  markWeekSchema,
  toggleModuleSchema,
])

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const body = await request.json().catch(() => ({}))
    const parsed = postSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid request' },
        { status: 400 }
      )
    }

    const labRef = db.collection('labs').doc(parsed.data.labId)
    const labSnap = await labRef.get()
    if (!labSnap.exists) {
      return NextResponse.json({ error: 'Lab not found.' }, { status: 404 })
    }
    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab

    if (parsed.data.action === 'save_attendance') {
      const { labId, sessionNumber, rows } = parsed.data
      const { sessions } = resolveLabSessionsOrEmpty(lab)
      const matchedSession = sessions.find(
        (s) => s.sessionNumber === sessionNumber
      )

      const access = await checkMentorLabAccess({
        db,
        user,
        lab,
        sessionDateYmd: matchedSession?.dateYmd,
      })

      if (!access.allowed) {
        return NextResponse.json(
          { error: 'You are not authorized to mark attendance for this lab/session.' },
          { status: 403 }
        )
      }

      const weekNumber = Math.ceil(sessionNumber / 2)
      const now = Timestamp.now()
      const batch = db.batch()
      for (const row of rows) {
        const ref = db
          .collection('attendance')
          .doc(`${labId}_${sessionNumber}_${row.studentId}`)
        batch.set(ref, {
          studentId: row.studentId,
          labId,
          sessionNumber,
          weekNumber,
          present: row.present,
          date: now,
        })
      }
      await batch.commit()

      return NextResponse.json({ success: true })
    }

    // mark_week_complete and toggle_module require Founder/admin or assigned mentor of the lab
    const isOwnerOrAdmin = user.role === 'admin' || lab.mentorId === uid
    if (!isOwnerOrAdmin) {
      return NextResponse.json(
        {
          error:
            'Only the assigned mentor or Founder can update week/module progress.',
        },
        { status: 403 }
      )
    }

    if (parsed.data.action === 'mark_week_complete') {
      const nextWeek = Math.min(parsed.data.week + 1, 16)
      const updatedCurrentWeek = Math.max(lab.currentWeek ?? 1, nextWeek)
      await labRef.update({
        weekCompleted: parsed.data.week,
        currentWeek: updatedCurrentWeek,
      })
      return NextResponse.json({
        success: true,
        weekCompleted: parsed.data.week,
        currentWeek: updatedCurrentWeek,
      })
    }

    // toggle_module
    const moduleName = parsed.data.module
    const currentModules = lab.modulesCompleted ?? []
    const updatedModules = currentModules.includes(moduleName)
      ? currentModules.filter((m) => m !== moduleName)
      : [...currentModules, moduleName]

    await labRef.update({ modulesCompleted: updatedModules })
    return NextResponse.json({
      success: true,
      modulesCompleted: updatedModules,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
