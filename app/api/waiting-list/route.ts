import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { getAdminFirestore } from '@/lib/firebase-admin'

export const dynamic = 'force-dynamic'

const WAITING_LIST_LIMIT = 12

const waitingListBodySchema = z.object({
  fullName: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().email('Enter a valid email address'),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+94|0)7\d{8}$/,
      'Enter a valid Sri Lankan WhatsApp number (e.g. 0771234567)'
    ),
})

function categorizeServerError(
  err: unknown
): 'permission' | 'missing_index' | 'network' | 'unknown' {
  const code = String((err as { code?: unknown })?.code ?? '').toLowerCase()
  const msg = String((err as { message?: unknown })?.message ?? '').toLowerCase()
  if (code.includes('permission') || msg.includes('permission')) {
    return 'permission'
  }
  if (code.includes('failed-precondition') || msg.includes('index')) {
    return 'missing_index'
  }
  if (
    code.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('econn') ||
    msg.includes('timeout')
  ) {
    return 'network'
  }
  return 'unknown'
}

export async function GET() {
  try {
    const db = getAdminFirestore()
    const countSnap = await db.collection('waitingList').count().get()
    const count = countSnap.data().count
    return NextResponse.json({
      count,
      limit: WAITING_LIST_LIMIT,
      isFull: count >= WAITING_LIST_LIMIT,
    })
  } catch (err) {
    const category = categorizeServerError(err)
    console.error(`[API /api/waiting-list GET] category=${category}`, err)
    return NextResponse.json(
      { error: 'Could not check waiting list capacity.', category },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const parsed = waitingListBodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid input.' },
        { status: 400 }
      )
    }

    const cleanEmail = parsed.data.email.toLowerCase()
    const cleanName = parsed.data.fullName
    const cleanPhone = parsed.data.phone

    const db = getAdminFirestore()
    const colRef = db.collection('waitingList')

    const outcome = await db.runTransaction(async (tx) => {
      const [allSnap, existingSnap] = await Promise.all([
        tx.get(colRef),
        tx.get(colRef.where('email', '==', cleanEmail).limit(1)),
      ])

      if (!existingSnap.empty) {
        return { status: 'duplicate' as const, count: allSnap.size }
      }
      if (allSnap.size >= WAITING_LIST_LIMIT) {
        return { status: 'full' as const, count: allSnap.size }
      }

      const newRef = colRef.doc()
      tx.set(newRef, {
        fullName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        notified: false,
        joinedAt: Timestamp.now(),
      })
      return { status: 'created' as const, id: newRef.id, count: allSnap.size + 1 }
    })

    if (outcome.status === 'duplicate') {
      return NextResponse.json(
        {
          error: "You're already on the waiting list — we'll be in touch!",
          code: 'duplicate',
          count: outcome.count,
        },
        { status: 409 }
      )
    }

    if (outcome.status === 'full') {
      return NextResponse.json(
        {
          error: 'The waiting list is full right now — please check back soon!',
          code: 'full',
          count: outcome.count,
        },
        { status: 409 }
      )
    }

    return NextResponse.json(
      { success: true, id: outcome.id, count: outcome.count },
      { status: 201 }
    )
  } catch (err) {
    const category = categorizeServerError(err)
    console.error(`[API /api/waiting-list POST] category=${category}`, err)
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.', category },
      { status: 500 }
    )
  }
}
