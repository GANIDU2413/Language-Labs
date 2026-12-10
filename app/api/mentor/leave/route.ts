import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import { validateLeaveDateRange } from '@/lib/leave'
import {
  buildAvailabilityContext,
  getAffectedSessionsForMentorRange,
  getSubstituteCandidatesForSession,
  validateAndBuildOverrides,
  type SubstituteCandidateOption,
} from '@/lib/leaveServer'
import { sendEmail } from '@/lib/resend'
import type { LeaveRequest } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

function serializeLeaveRequest(r: LeaveRequest) {
  return {
    id: r.id,
    mentorId: r.mentorId,
    mentorName: r.mentorName,
    isFounderLeave: Boolean(r.isFounderLeave),
    startDate: r.startDate,
    endDate: r.endDate,
    leaveType: r.leaveType,
    reason: r.reason,
    status: r.status,
    affectedSessions: r.affectedSessions ?? [],
    rejectionReason: r.rejectionReason ?? null,
    reviewedByName: r.reviewedByName ?? null,
    createdAtMillis: toMillis(r.createdAt),
    reviewedAtMillis: toMillis(r.reviewedAt) || null,
    cancelledAtMillis: toMillis(r.cancelledAt) || null,
  }
}

const resolutionSchema = z.object({
  labId: z.string().min(1),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  resolution: z.enum(['substituted', 'not_held']),
  substituteMentorId: z.string().optional(),
})

const createLeaveSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid start date'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid end date'),
  leaveType: z.enum(['sick', 'casual', 'personal', 'emergency', 'other']),
  reason: z.string().trim().min(3, 'Provide a reason for your leave.'),
  resolutions: z.array(resolutionSchema).optional(),
})

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'
    const url = new URL(request.url)
    const previewStart = url.searchParams.get('previewStart')?.trim()
    const previewEnd = url.searchParams.get('previewEnd')?.trim()

    const requestsSnap = await db
      .collection('leaveRequests')
      .where('mentorId', '==', uid)
      .get()

    const requests = requestsSnap.docs
      .map((d) =>
        serializeLeaveRequest({
          id: d.id,
          ...(d.data() as Omit<LeaveRequest, 'id'>),
        } as LeaveRequest)
      )
      .sort((a, b) => b.createdAtMillis - a.createdAtMillis)

    let previewSessions: {
      labId: string
      labName: string
      sessionNumber: number
      sessionDate: string
      startTimeLabel: string
    }[] = []
    const substituteCandidatesByKey: Record<string, SubstituteCandidateOption[]> =
      {}

    if (previewStart && previewEnd) {
      const check = validateLeaveDateRange(previewStart, previewEnd)
      if (!check.valid) {
        return NextResponse.json({ error: check.error }, { status: 400 })
      }
      const affected = await getAffectedSessionsForMentorRange(
        db,
        uid,
        previewStart,
        previewEnd
      )
      previewSessions = affected.map((s) => ({
        labId: s.labId,
        labName: s.labName,
        sessionNumber: s.sessionNumber,
        sessionDate: s.sessionDate,
        startTimeLabel: s.startTimeLabel,
      }))

      if (isAdmin && affected.length > 0) {
        const ctx = await buildAvailabilityContext(db)
        for (const s of affected) {
          substituteCandidatesByKey[`${s.labId}_${s.sessionDate}`] =
            getSubstituteCandidatesForSession({
              directory: ctx.directory,
              scheduledByMentor: ctx.scheduledByMentor,
              approvedLeaves: ctx.approvedLeaves,
              originalMentorId: uid,
              targetSession: {
                labId: s.labId,
                labName: s.labName,
                dateYmd: s.sessionDate,
                startAtMs: s.startAtMs,
                endAtMs: s.endAtMs,
              },
            })
        }
      }
    }

    return NextResponse.json({
      isAdmin,
      requests,
      previewSessions,
      substituteCandidatesByKey,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'

    const body = await request.json().catch(() => ({}))
    const parsed = createLeaveSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid leave request.' },
        { status: 400 }
      )
    }

    const { startDate, endDate, leaveType, reason, resolutions } = parsed.data
    const rangeCheck = validateLeaveDateRange(startDate, endDate)
    if (!rangeCheck.valid) {
      return NextResponse.json({ error: rangeCheck.error }, { status: 400 })
    }

    // Prevent overlapping active (pending/approved) requests for the same mentor
    const existingSnap = await db
      .collection('leaveRequests')
      .where('mentorId', '==', uid)
      .get()

    const overlap = existingSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveRequest, 'id'>) }) as LeaveRequest)
      .find(
        (r) =>
          (r.status === 'pending' || r.status === 'approved') &&
          r.startDate <= endDate &&
          startDate <= r.endDate
      )

    if (overlap) {
      return NextResponse.json(
        {
          error: `You already have an active (${overlap.status}) leave request covering ${overlap.startDate} to ${overlap.endDate}.`,
        },
        { status: 409 }
      )
    }

    const affected = await getAffectedSessionsForMentorRange(
      db,
      uid,
      startDate,
      endDate
    )

    const mentorName = user.fullName || user.email
    const nowTs = Timestamp.now()
    const leaveRef = db.collection('leaveRequests').doc()

    if (isAdmin) {
      // Founder leave requires no approval from anyone else; resolve any affected sessions now.
      let updatedAffected = affected.map((s) => ({
        labId: s.labId,
        labName: s.labName,
        sessionNumber: s.sessionNumber,
        sessionDate: s.sessionDate,
        startTimeLabel: s.startTimeLabel,
      }))

      if (affected.length > 0) {
        try {
          const result = await validateAndBuildOverrides({
            db,
            leaveRequestId: leaveRef.id,
            originalMentorId: uid,
            affectedSessions: affected,
            resolutions: resolutions ?? [],
          })
          updatedAffected = result.updatedAffected
        } catch (err) {
          return NextResponse.json(
            {
              error:
                err instanceof Error
                  ? err.message
                  : 'Resolve each affected session before submitting.',
            },
            { status: 400 }
          )
        }
      }

      const leaveDoc = {
        mentorId: uid,
        mentorName,
        isFounderLeave: true,
        startDate,
        endDate,
        leaveType,
        reason,
        status: 'approved' as const,
        affectedSessions: updatedAffected,
        reviewedBy: uid,
        reviewedByName: mentorName,
        reviewedAt: nowTs,
        createdAt: nowTs,
        updatedAt: nowTs,
      }
      await leaveRef.set(leaveDoc)
      return NextResponse.json(
        {
          id: leaveRef.id,
          request: serializeLeaveRequest({
            id: leaveRef.id,
            ...leaveDoc,
          } as unknown as LeaveRequest),
        },
        { status: 201 }
      )
    }

    // Mentor leave: stays 'pending' until Founder approves or rejects
    const leaveDoc = {
      mentorId: uid,
      mentorName,
      isFounderLeave: false,
      startDate,
      endDate,
      leaveType,
      reason,
      status: 'pending' as const,
      affectedSessions: affected.map((s) => ({
        labId: s.labId,
        labName: s.labName,
        sessionNumber: s.sessionNumber,
        sessionDate: s.sessionDate,
        startTimeLabel: s.startTimeLabel,
      })),
      createdAt: nowTs,
      updatedAt: nowTs,
    }
    await leaveRef.set(leaveDoc)

    // Non-blocking notification to ADMIN_EMAIL
    const adminEmail = process.env.ADMIN_EMAIL?.trim()
    if (adminEmail) {
      try {
        await sendEmail(
          adminEmail,
          `New Leave Request: ${mentorName} (${startDate} to ${endDate})`,
          `<div style="font-family:sans-serif;max-width:540px;color:#0A1628;">
            <h2>New Mentor Leave Request</h2>
            <p><strong>Mentor:</strong> ${mentorName}</p>
            <p><strong>Dates:</strong> ${startDate} to ${endDate}</p>
            <p><strong>Type:</strong> ${leaveType}</p>
            <p><strong>Affected sessions:</strong> ${affected.length}</p>
            <p><strong>Reason:</strong> ${reason}</p>
          </div>`
        )
      } catch (err) {
        console.error('Failed to notify Founder of leave request:', err)
      }
    }

    return NextResponse.json(
      {
        id: leaveRef.id,
        request: serializeLeaveRequest({
          id: leaveRef.id,
          ...leaveDoc,
        } as unknown as LeaveRequest),
      },
      { status: 201 }
    )
  } catch (err) {
    return serverErrorResponse(err)
  }
}
