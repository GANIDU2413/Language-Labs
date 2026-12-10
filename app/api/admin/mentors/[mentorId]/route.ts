import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import {
  getStrictAdminAuth,
  requireAdminUser,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import type { User } from '@/types'

interface RouteContext {
  params: Promise<{ mentorId: string }>
}

const patchMentorSchema = z.object({
  active: z.boolean(),
})

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const adminAuth = await getStrictAdminAuth()
    const { mentorId } = await context.params

    if (!mentorId) {
      return NextResponse.json({ error: 'Missing mentorId' }, { status: 400 })
    }

    const body = await request.json().catch(() => ({}))
    const parsed = patchMentorSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid update payload' },
        { status: 400 }
      )
    }

    const userSnap = await db.collection('users').doc(mentorId).get()
    if (!userSnap.exists) {
      return NextResponse.json({ error: 'Mentor account not found.' }, { status: 404 })
    }

    const targetUser = userSnap.data() as User
    if (targetUser.role !== 'mentor') {
      return NextResponse.json(
        { error: 'Only mentor accounts can be activated or deactivated here.' },
        { status: 400 }
      )
    }

    const { active } = parsed.data
    const disabled = !active

    await adminAuth.updateUser(mentorId, { disabled })

    const now = Timestamp.now()
    const batch = db.batch()
    batch.update(db.collection('users').doc(mentorId), {
      disabled,
      disabledAt: disabled ? now : FieldValue.delete(),
    })
    batch.update(db.collection('mentors').doc(mentorId), {
      active,
      updatedAt: now,
    })
    await batch.commit()

    const mentor = await getUnifiedMentorById(db, mentorId)
    return NextResponse.json({ success: true, mentor })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
