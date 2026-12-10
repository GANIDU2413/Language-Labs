import { NextResponse } from 'next/server'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  buildAvailabilityContext,
  getAffectedSessionsForMentorRange,
  getSubstituteCandidatesForSession,
  type SubstituteCandidateOption,
} from '@/lib/leaveServer'
import type { LeaveRequest } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)

    const [requestsSnap, availability] = await Promise.all([
      db.collection('leaveRequests').get(),
      buildAvailabilityContext(db),
    ])

    const allRequests = requestsSnap.docs.map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as Omit<LeaveRequest, 'id'>),
        }) as LeaveRequest
    )

    // Pending first, then newest first
    allRequests.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1
      if (b.status === 'pending' && a.status !== 'pending') return 1
      return toMillis(b.createdAt) - toMillis(a.createdAt)
    })

    const serialized = await Promise.all(
      allRequests.map(async (r) => {
        const sessionCandidates: Record<string, SubstituteCandidateOption[]> = {}
        let affectedSessions = r.affectedSessions ?? []

        if (r.status === 'pending') {
          // Recompute fresh affected sessions in case lab assignments changed
          const freshAffected = await getAffectedSessionsForMentorRange(
            db,
            r.mentorId,
            r.startDate,
            r.endDate
          )
          affectedSessions = freshAffected.map((s) => ({
            labId: s.labId,
            labName: s.labName,
            sessionNumber: s.sessionNumber,
            sessionDate: s.sessionDate,
            startTimeLabel: s.startTimeLabel,
          }))

          for (const s of freshAffected) {
            sessionCandidates[`${s.labId}_${s.sessionDate}`] =
              getSubstituteCandidatesForSession({
                directory: availability.directory,
                scheduledByMentor: availability.scheduledByMentor,
                approvedLeaves: availability.approvedLeaves,
                originalMentorId: r.mentorId,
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
          affectedSessions,
          sessionCandidates,
          rejectionReason: r.rejectionReason ?? null,
          reviewedByName: r.reviewedByName ?? null,
          createdAtMillis: toMillis(r.createdAt),
          reviewedAtMillis: toMillis(r.reviewedAt) || null,
          cancelledAtMillis: toMillis(r.cancelledAt) || null,
        }
      })
    )

    return NextResponse.json({ requests: serialized })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
