import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import type { LeaveRequest } from '@/types'

interface RouteContext {
  params: Promise<{ leaveId: string }>
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { uid, db } = await requireMentorOrAdmin(request)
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

    const existing = snap.data() as LeaveRequest
    if (existing.mentorId !== uid) {
      return NextResponse.json(
        { error: 'You can only cancel your own leave requests.' },
        { status: 403 }
      )
    }

    if (existing.status !== 'pending') {
      return NextResponse.json(
        { error: 'Only pending leave requests can be cancelled.' },
        { status: 400 }
      )
    }

    const nowTs = Timestamp.now()
    await docRef.update({
      status: 'cancelled',
      cancelledAt: nowTs,
      updatedAt: nowTs,
    })

    return NextResponse.json({ success: true, status: 'cancelled' })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
