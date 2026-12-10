import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import {
  checkMentorLabAccess,
  resolveLabSessionsOrEmpty,
} from '@/lib/mentorAccess'
import { toColomboDateString } from '@/lib/schedule'
import {
  canMentorCheckOut,
  computeCheckInStatus,
  evaluateCheckInWindow,
} from '@/lib/sessions'
import type { Lab, MentorAttendanceRecord } from '@/types'

const checkInSchema = z.object({
  labId: z.string().trim().min(1, 'labId is required'),
  sessionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'sessionDate must be YYYY-MM-DD'),
  action: z.enum(['check_in', 'check_out']).default('check_in'),
})

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const body = await request.json().catch(() => ({}))
    const parsed = checkInSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid check-in request.' },
        { status: 400 }
      )
    }

    const { labId, sessionDate, action } = parsed.data
    const serverNow = new Date()
    const todayYmd = toColomboDateString(serverNow)

    const labSnap = await db.collection('labs').doc(labId).get()
    if (!labSnap.exists) {
      return NextResponse.json({ error: 'Lab not found.' }, { status: 404 })
    }

    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab
    if (lab.status === 'completed') {
      return NextResponse.json(
        { error: 'This lab has already completed.' },
        { status: 400 }
      )
    }

    const { needsReview, sessions } = resolveLabSessionsOrEmpty(lab)
    if (needsReview) {
      return NextResponse.json(
        {
          error:
            'This lab’s schedule needs review before check-in is allowed.',
        },
        { status: 400 }
      )
    }

    const session = sessions.find((s) => s.dateYmd === sessionDate)
    if (!session) {
      return NextResponse.json(
        { error: 'No session is scheduled on this date for this lab.' },
        { status: 400 }
      )
    }

    if (sessionDate !== todayYmd) {
      return NextResponse.json(
        { error: 'Check-in is only allowed on the day of the session.' },
        { status: 400 }
      )
    }

    const access = await checkMentorLabAccess({
      db,
      user,
      lab,
      sessionDateYmd: sessionDate,
    })

    // Only the assigned mentor or the approved substitute for this session date may check in
    const isMentorForThisSession =
      access.isSubstituteForDate || (access.isAssignedMentor && !access.override)

    if (access.override?.resolution === 'not_held') {
      return NextResponse.json(
        { error: 'This session has been marked as Not held.' },
        { status: 409 }
      )
    }

    if (
      access.override?.resolution === 'substituted' &&
      !access.isSubstituteForDate
    ) {
      return NextResponse.json(
        {
          error:
            'You are on approved leave / substituted for this session and cannot check in.',
        },
        { status: 409 }
      )
    }

    if (!isMentorForThisSession) {
      return NextResponse.json(
        {
          error:
            'Only the assigned mentor or approved substitute for this session can check in.',
        },
        { status: 403 }
      )
    }

    const docId = `${labId}_${sessionDate}_${uid}`
    const docRef = db.collection('mentorAttendance').doc(docId)
    const existingSnap = await docRef.get()

    if (action === 'check_in') {
      if (existingSnap.exists) {
        return NextResponse.json(
          { error: 'You have already checked in for this session.' },
          { status: 409 }
        )
      }

      const window = evaluateCheckInWindow(
        session.startAt,
        session.endAt,
        serverNow
      )
      if (!window.canCheckIn) {
        return NextResponse.json(
          {
            error:
              window.reason === 'too_early'
                ? 'Check-in opens 30 minutes before the session starts.'
                : 'Check-in window has closed because the session already ended.',
          },
          { status: 400 }
        )
      }

      const { status, lateMinutes } = computeCheckInStatus(
        session.startAt,
        serverNow
      )
      const nowTs = Timestamp.fromDate(serverNow)

      const record: Omit<
        MentorAttendanceRecord,
        'id' | 'scheduledStartAt' | 'scheduledEndAt' | 'checkInAt' | 'createdAt'
      > & {
        scheduledStartAt: Timestamp
        scheduledEndAt: Timestamp
        checkInAt: Timestamp
        createdAt: Timestamp
      } = {
        labId: lab.id,
        labName: lab.name,
        mentorId: uid,
        sessionNumber: session.sessionNumber,
        weekNumber: session.weekNumber,
        sessionDate,
        scheduledStartAt: Timestamp.fromDate(session.startAt),
        scheduledEndAt: Timestamp.fromDate(session.endAt),
        checkInAt: nowTs,
        status,
        lateMinutes,
        isSubstitute: access.isSubstituteForDate,
        createdAt: nowTs,
      }

      await docRef.set(record)
      return NextResponse.json({
        success: true,
        status,
        lateMinutes,
        checkInAtMillis: nowTs.toMillis(),
      })
    }

    // Check-out
    if (!existingSnap.exists) {
      return NextResponse.json(
        { error: 'You must check in before checking out.' },
        { status: 400 }
      )
    }
    const existing = existingSnap.data() as MentorAttendanceRecord
    if (existing.checkOutAt) {
      return NextResponse.json(
        { error: 'You have already checked out for this session.' },
        { status: 409 }
      )
    }

    const canOut = canMentorCheckOut({
      sessionDateYmd: sessionDate,
      sessionEndAt: session.endAt,
      now: serverNow,
      hasCheckedIn: Boolean(existing.checkInAt),
      hasCheckedOut: Boolean(existing.checkOutAt),
    })

    if (!canOut) {
      return NextResponse.json(
        {
          error:
            'Check-out is available once the session reaches its scheduled end time.',
        },
        { status: 400 }
      )
    }

    const outTs = Timestamp.fromDate(serverNow)
    await docRef.update({ checkOutAt: outTs })

    return NextResponse.json({
      success: true,
      checkOutAtMillis: outTs.toMillis(),
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
