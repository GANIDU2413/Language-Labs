import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  getAffectedSessionsForMentorRange,
  validateAndBuildOverrides,
} from '@/lib/leaveServer'
import { sendEmail } from '@/lib/resend'
import type { LeaveRequest, User } from '@/types'

interface RouteContext {
  params: Promise<{ leaveId: string }>
}

const approveOrRejectSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('approve'),
    resolutions: z
      .array(
        z.object({
          labId: z.string().min(1),
          sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          resolution: z.enum(['substituted', 'not_held']),
          substituteMentorId: z.string().optional(),
        })
      )
      .default([]),
  }),
  z.object({
    action: z.literal('reject'),
    rejectionReason: z
      .string()
      .trim()
      .min(3, 'Provide a reason for rejecting this leave request.'),
  }),
])

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { uid, user, db } = await requireAdminUser(request)
    const { leaveId } = await context.params

    if (!leaveId) {
      return NextResponse.json({ error: 'Missing leaveId' }, { status: 400 })
    }

    const docRef = db.collection('leaveRequests').doc(leaveId)
    const snap = await docRef.get()
    if (!snap.exists) {
      return NextResponse.json(
        { error: 'Leave request not found.' },
        { status: 404 }
      )
    }

    const existing = {
      id: snap.id,
      ...(snap.data() as Omit<LeaveRequest, 'id'>),
    } as LeaveRequest

    if (existing.status !== 'pending') {
      return NextResponse.json(
        { error: `This leave request is already ${existing.status}.` },
        { status: 400 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const parsed = approveOrRejectSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid leave review payload' },
        { status: 400 }
      )
    }

    const adminName = user.fullName || user.email
    const nowTs = Timestamp.now()

    const mentorUserSnap = await db
      .collection('users')
      .doc(existing.mentorId)
      .get()
    const mentorEmail = mentorUserSnap.exists
      ? (mentorUserSnap.data() as User).email
      : null

    if (parsed.data.action === 'reject') {
      const reason = parsed.data.rejectionReason
      await docRef.update({
        status: 'rejected',
        rejectionReason: reason,
        reviewedBy: uid,
        reviewedByName: adminName,
        reviewedAt: nowTs,
        updatedAt: nowTs,
      })

      if (mentorEmail) {
        try {
          await sendEmail(
            mentorEmail,
            `Leave Request Rejected (${existing.startDate} to ${existing.endDate})`,
            `<div style="font-family:sans-serif;max-width:540px;color:#0A1628;">
              <h2>Leave Request Update</h2>
              <p>Hello ${existing.mentorName},</p>
              <p>Your leave request from <strong>${existing.startDate}</strong> to <strong>${existing.endDate}</strong> was <strong>rejected</strong>.</p>
              <p><strong>Reason:</strong> ${reason}</p>
            </div>`
          )
        } catch (err) {
          console.error('Failed to email mentor on leave rejection:', err)
        }
      }

      return NextResponse.json({ success: true, status: 'rejected' })
    }

    // action === 'approve'
    const affected = await getAffectedSessionsForMentorRange(
      db,
      existing.mentorId,
      existing.startDate,
      existing.endDate
    )

    let updatedAffected = existing.affectedSessions ?? []
    if (affected.length > 0) {
      try {
        const res = await validateAndBuildOverrides({
          db,
          leaveRequestId: existing.id,
          originalMentorId: existing.mentorId,
          affectedSessions: affected,
          resolutions: parsed.data.resolutions,
        })
        updatedAffected = res.updatedAffected
      } catch (err) {
        return NextResponse.json(
          {
            error:
              err instanceof Error
                ? err.message
                : 'Resolve every affected session before approving.',
          },
          { status: 400 }
        )
      }
    }

    await docRef.update({
      status: 'approved',
      affectedSessions: updatedAffected,
      reviewedBy: uid,
      reviewedByName: adminName,
      reviewedAt: nowTs,
      updatedAt: nowTs,
    })

    if (mentorEmail) {
      try {
        await sendEmail(
          mentorEmail,
          `Leave Request Approved (${existing.startDate} to ${existing.endDate})`,
          `<div style="font-family:sans-serif;max-width:540px;color:#0A1628;">
            <h2>Leave Request Approved</h2>
            <p>Hello ${existing.mentorName},</p>
            <p>Your leave request from <strong>${existing.startDate}</strong> to <strong>${existing.endDate}</strong> has been <strong>approved</strong>.</p>
          </div>`
        )
      } catch (err) {
        console.error('Failed to email mentor on leave approval:', err)
      }
    }

    return NextResponse.json({
      success: true,
      status: 'approved',
      affectedSessions: updatedAffected,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
