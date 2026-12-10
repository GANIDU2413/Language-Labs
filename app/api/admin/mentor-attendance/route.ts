import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { getMentorDirectory } from '@/lib/mentorDirectory'
import { computeMonthlyMentorTotals } from '@/lib/leave'
import { resolveLabSessionsOrEmpty } from '@/lib/mentorAccess'
import { colomboDateTimeToUtc, toColomboDateString } from '@/lib/schedule'
import { resolveMentorSessionStatus } from '@/lib/sessions'
import type {
  Lab,
  LeaveSessionOverride,
  MentorAttendanceAudit,
  MentorAttendanceRecord,
  MentorSessionEffectiveStatus,
} from '@/types'

function toMillis(ts: unknown): number | null {
  if (!ts) return null
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return null
}

export interface AdminMentorAttendanceRow {
  rowKey: string
  attendanceDocId: string
  labId: string
  labName: string
  mentorId: string
  mentorName: string
  isFounder: boolean
  isSubstituteAssignment: boolean
  originalMentorName?: string | null
  substituteMentorName?: string | null
  sessionNumber: number
  weekNumber: number
  sessionDate: string
  startAtMillis: number
  endAtMillis: number
  effectiveStatus: MentorSessionEffectiveStatus
  substitutePunctuality?: MentorSessionEffectiveStatus | null
  lateMinutes: number
  checkInAtMillis: number | null
  checkOutAtMillis: number | null
  correctedByAdmin: boolean
  correctionReason: string | null
}

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const url = new URL(request.url)
    const filterMentorId = url.searchParams.get('mentorId')?.trim() || ''
    const filterLabId = url.searchParams.get('labId')?.trim() || ''
    const filterStartDate = url.searchParams.get('startDate')?.trim() || ''
    const filterEndDate = url.searchParams.get('endDate')?.trim() || ''
    const filterMonth = url.searchParams.get('month')?.trim() || ''

    const [directory, labsSnap, attendanceSnap, overridesSnap, auditsSnap] =
      await Promise.all([
        getMentorDirectory(db, { activeOnly: false }),
        db.collection('labs').get(),
        db.collection('mentorAttendance').get(),
        db.collection('leaveSessionOverrides').get(),
        db.collection('mentorAttendanceAudits').get(),
      ])

    const dirById = new Map(directory.map((m) => [m.uid, m]))

    const attByDocId = new Map<string, MentorAttendanceRecord>()
    for (const d of attendanceSnap.docs) {
      attByDocId.set(d.id, {
        id: d.id,
        ...(d.data() as Omit<MentorAttendanceRecord, 'id'>),
      })
    }

    const overrideByLabDate = new Map<string, LeaveSessionOverride>()
    for (const d of overridesSnap.docs) {
      const ov = {
        id: d.id,
        ...(d.data() as Omit<LeaveSessionOverride, 'id'>),
      }
      overrideByLabDate.set(`${ov.labId}_${ov.sessionDate}`, ov)
    }

    const now = new Date()
    const todayYmd = toColomboDateString(now)

    const labs = labsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<Lab, 'id'>) }) as Lab
    )

    const allRows: AdminMentorAttendanceRow[] = []

    for (const lab of labs) {
      if (!lab.mentorId) continue
      const mentor = dirById.get(lab.mentorId)
      const mentorName = mentor?.name ?? 'Assigned Mentor'
      const { sessions } = resolveLabSessionsOrEmpty(lab)

      for (const s of sessions) {
        const labDateKey = `${lab.id}_${s.dateYmd}`
        const ov = overrideByLabDate.get(labDateKey)
        const primaryDocId = `${lab.id}_${s.dateYmd}_${lab.mentorId}`
        const att = attByDocId.get(primaryDocId)

        const hasExplicitFilter = Boolean(
          filterStartDate || filterEndDate || filterMonth
        )
        const includeByTimeline =
          s.dateYmd <= todayYmd || Boolean(att) || Boolean(ov) || hasExplicitFilter
        if (!includeByTimeline) continue

        const overrideResolution =
          ov?.resolution === 'not_held'
            ? 'not_held'
            : ov?.resolution === 'substituted'
              ? 'substituted'
              : null

        const effectiveStatus = resolveMentorSessionStatus({
          sessionStartAt: s.startAt,
          sessionEndAt: s.endAt,
          now,
          checkInRecord: att ? { status: att.status } : null,
          overrideResolution,
          isSubstituteViewing: false,
        })

        const substituteName = ov?.substituteMentorId
          ? (dirById.get(ov.substituteMentorId)?.name ?? 'Substitute')
          : null

        allRows.push({
          rowKey: `primary_${primaryDocId}`,
          attendanceDocId: primaryDocId,
          labId: lab.id,
          labName: lab.name,
          mentorId: lab.mentorId,
          mentorName,
          isFounder: Boolean(mentor?.isFounder),
          isSubstituteAssignment: false,
          substituteMentorName: substituteName,
          sessionNumber: s.sessionNumber,
          weekNumber: s.weekNumber,
          sessionDate: s.dateYmd,
          startAtMillis: s.startAt.getTime(),
          endAtMillis: s.endAt.getTime(),
          effectiveStatus,
          lateMinutes: att?.lateMinutes ?? 0,
          checkInAtMillis: toMillis(att?.checkInAt),
          checkOutAtMillis: toMillis(att?.checkOutAt),
          correctedByAdmin: Boolean(att?.correctedByAdmin),
          correctionReason: att?.correctionReason ?? null,
        })

        // Add row for the substitute mentor when covered
        if (ov?.resolution === 'substituted' && ov.substituteMentorId) {
          const subId = ov.substituteMentorId
          const subDir = dirById.get(subId)
          const subDocId = `${lab.id}_${s.dateYmd}_${subId}`
          const subAtt = attByDocId.get(subDocId)
          const subPunctuality = resolveMentorSessionStatus({
            sessionStartAt: s.startAt,
            sessionEndAt: s.endAt,
            now,
            checkInRecord: subAtt ? { status: subAtt.status } : null,
            overrideResolution: 'substituted',
            isSubstituteViewing: true,
          })

          allRows.push({
            rowKey: `sub_${subDocId}`,
            attendanceDocId: subDocId,
            labId: lab.id,
            labName: lab.name,
            mentorId: subId,
            mentorName: subDir?.name ?? 'Substitute Mentor',
            isFounder: Boolean(subDir?.isFounder),
            isSubstituteAssignment: true,
            originalMentorName: mentorName,
            sessionNumber: s.sessionNumber,
            weekNumber: s.weekNumber,
            sessionDate: s.dateYmd,
            startAtMillis: s.startAt.getTime(),
            endAtMillis: s.endAt.getTime(),
            effectiveStatus: 'substituted',
            substitutePunctuality: subPunctuality,
            lateMinutes: subAtt?.lateMinutes ?? 0,
            checkInAtMillis: toMillis(subAtt?.checkInAt),
            checkOutAtMillis: toMillis(subAtt?.checkOutAt),
            correctedByAdmin: Boolean(subAtt?.correctedByAdmin),
            correctionReason: subAtt?.correctionReason ?? null,
          })
        }
      }
    }

    const filteredRows = allRows
      .filter((row) => {
        if (filterMentorId && row.mentorId !== filterMentorId) return false
        if (filterLabId && row.labId !== filterLabId) return false
        if (filterStartDate && row.sessionDate < filterStartDate) return false
        if (filterEndDate && row.sessionDate > filterEndDate) return false
        if (filterMonth && !row.sessionDate.startsWith(filterMonth)) return false
        return true
      })
      .sort((a, b) => b.startAtMillis - a.startAtMillis)

    const monthlyTotals = computeMonthlyMentorTotals(filteredRows)

    const audits = auditsSnap.docs
      .map((d) => {
        const a = {
          id: d.id,
          ...(d.data() as Omit<MentorAttendanceAudit, 'id'>),
        }
        return {
          id: a.id,
          attendanceDocId: a.attendanceDocId,
          labId: a.labId,
          labName: a.labName,
          sessionDate: a.sessionDate,
          sessionNumber: a.sessionNumber,
          mentorId: a.mentorId,
          mentorName: a.mentorName,
          previousValue: a.previousValue,
          newValue: a.newValue,
          reason: a.reason,
          changedByName: a.changedByName,
          changedAtMillis: toMillis(a.changedAt) ?? 0,
        }
      })
      .filter((a) => {
        if (filterMentorId && a.mentorId !== filterMentorId) return false
        if (filterLabId && a.labId !== filterLabId) return false
        return true
      })
      .sort((a, b) => b.changedAtMillis - a.changedAtMillis)
      .slice(0, 100)

    return NextResponse.json({
      todayYmd,
      rows: filteredRows,
      monthlyTotals,
      audits,
      mentors: directory.map((m) => ({
        uid: m.uid,
        name: m.name,
        isFounder: m.isFounder,
        active: m.active,
      })),
      labs: labs
        .map((l) => ({ id: l.id, name: l.name, status: l.status }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

const correctionSchema = z.object({
  labId: z.string().min(1),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mentorId: z.string().min(1),
  newStatus: z.enum(['on_time', 'late', 'absent']),
  lateMinutes: z.number().int().min(0).max(600).optional(),
  checkInTimeHHmm: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional()
    .or(z.literal('')),
  checkOutTimeHHmm: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional()
    .or(z.literal('')),
  reason: z
    .string()
    .trim()
    .min(3, 'A reason (at least 3 characters) is required to correct attendance.'),
})

export async function PATCH(request: Request) {
  try {
    const { uid, user, db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = correctionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Invalid correction payload.',
        },
        { status: 400 }
      )
    }

    const {
      labId,
      sessionDate,
      mentorId,
      newStatus,
      lateMinutes,
      checkInTimeHHmm,
      checkOutTimeHHmm,
      reason,
    } = parsed.data

    const [labSnap, overrideSnap, directory] = await Promise.all([
      db.collection('labs').doc(labId).get(),
      db.collection('leaveSessionOverrides').doc(`${labId}_${sessionDate}`).get(),
      getMentorDirectory(db, { activeOnly: false }),
    ])

    if (!labSnap.exists) {
      return NextResponse.json({ error: 'Lab not found.' }, { status: 404 })
    }

    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab
    const { sessions } = resolveLabSessionsOrEmpty(lab)
    const session = sessions.find((s) => s.dateYmd === sessionDate)
    if (!session) {
      return NextResponse.json(
        { error: 'Session not found on this lab.' },
        { status: 404 }
      )
    }

    const ov = overrideSnap.exists
      ? (overrideSnap.data() as LeaveSessionOverride)
      : null
    const isPrimary = lab.mentorId === mentorId
    const isSub =
      ov?.resolution === 'substituted' && ov.substituteMentorId === mentorId

    if (!isPrimary && !isSub) {
      return NextResponse.json(
        { error: 'Mentor is not assigned or substituting for this session.' },
        { status: 400 }
      )
    }

    const attendanceDocId = `${labId}_${sessionDate}_${mentorId}`
    const attRef = db.collection('mentorAttendance').doc(attendanceDocId)
    const existingSnap = await attRef.get()
    const existingAtt = existingSnap.exists
      ? (existingSnap.data() as MentorAttendanceRecord)
      : null

    const now = new Date()
    const previousEffective = resolveMentorSessionStatus({
      sessionStartAt: session.startAt,
      sessionEndAt: session.endAt,
      now,
      checkInRecord: existingAtt ? { status: existingAtt.status } : null,
      overrideResolution:
        ov?.resolution === 'not_held'
          ? 'not_held'
          : ov?.resolution === 'substituted'
            ? 'substituted'
            : null,
      isSubstituteViewing: isSub,
    })

    const previousValue = {
      status: previousEffective,
      lateMinutes: existingAtt?.lateMinutes ?? 0,
      checkInAtMillis: toMillis(existingAtt?.checkInAt),
      checkOutAtMillis: toMillis(existingAtt?.checkOutAt),
    }

    const resolvedLateMinutes =
      newStatus === 'late' ? Math.max(1, lateMinutes ?? 1) : 0

    let checkInTs: Timestamp | undefined
    if (newStatus !== 'absent') {
      if (checkInTimeHHmm) {
        checkInTs = Timestamp.fromDate(
          colomboDateTimeToUtc(sessionDate, checkInTimeHHmm)
        )
      } else if (existingAtt?.checkInAt) {
        checkInTs = Timestamp.fromDate(existingAtt.checkInAt.toDate())
      } else {
        checkInTs = Timestamp.fromDate(session.startAt)
      }
    }

    let checkOutTs: Timestamp | undefined
    if (newStatus !== 'absent') {
      if (checkOutTimeHHmm) {
        checkOutTs = Timestamp.fromDate(
          colomboDateTimeToUtc(sessionDate, checkOutTimeHHmm)
        )
      } else if (existingAtt?.checkOutAt) {
        checkOutTs = Timestamp.fromDate(existingAtt.checkOutAt.toDate())
      }
    }

    const nowTs = Timestamp.now()

    if (existingSnap.exists) {
      await attRef.update({
        status: newStatus,
        lateMinutes: resolvedLateMinutes,
        checkInAt: checkInTs ? checkInTs : FieldValue.delete(),
        checkOutAt: checkOutTs ? checkOutTs : FieldValue.delete(),
        correctedByAdmin: true,
        correctionReason: reason,
      })
    } else {
      await attRef.set({
        labId: lab.id,
        labName: lab.name,
        mentorId,
        sessionNumber: session.sessionNumber,
        weekNumber: session.weekNumber,
        sessionDate,
        scheduledStartAt: Timestamp.fromDate(session.startAt),
        scheduledEndAt: Timestamp.fromDate(session.endAt),
        ...(checkInTs ? { checkInAt: checkInTs } : {}),
        ...(checkOutTs ? { checkOutAt: checkOutTs } : {}),
        status: newStatus,
        lateMinutes: resolvedLateMinutes,
        isSubstitute: isSub,
        correctedByAdmin: true,
        correctionReason: reason,
        createdAt: nowTs,
      })
    }

    const targetMentor = directory.find((m) => m.uid === mentorId)
    const adminName = user.fullName || user.email

    await db.collection('mentorAttendanceAudits').add({
      attendanceDocId,
      labId: lab.id,
      labName: lab.name,
      sessionDate,
      sessionNumber: session.sessionNumber,
      mentorId,
      mentorName: targetMentor?.name ?? 'Mentor',
      previousValue,
      newValue: {
        status: newStatus,
        lateMinutes: resolvedLateMinutes,
        checkInAtMillis: checkInTs ? checkInTs.toMillis() : null,
        checkOutAtMillis: checkOutTs ? checkOutTs.toMillis() : null,
      },
      reason,
      changedBy: uid,
      changedByName: adminName,
      changedAt: nowTs,
    })

    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
