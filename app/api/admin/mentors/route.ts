import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import {
  getStrictAdminAuth,
  requireAdminUser,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import { getMentorDirectory } from '@/lib/mentorDirectory'
import { formatFullName } from '@/lib/utils'

const createMentorSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters'),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+94|0)7\d{8}$|^\+?\d{9,15}$/,
      'Enter a valid WhatsApp number (e.g. 0771234567)'
    ),
  experience: z
    .string()
    .trim()
    .min(3, 'Experience is required'),
  photoUrl: z.string().trim().url('Invalid photo URL').optional(),
})

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const directory = await getMentorDirectory(db)
    const mentors = directory.filter((m) => !m.isFounder)
    const founder = directory.find((m) => m.isFounder) ?? null

    return NextResponse.json({ mentors, founder, directory })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const adminAuth = await getStrictAdminAuth()

    const body = await request.json().catch(() => ({}))
    const parsed = createMentorSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid mentor details' },
        { status: 400 }
      )
    }

    const cleanEmail = parsed.data.email.toLowerCase()
    const formatted = formatFullName(parsed.data.firstName, parsed.data.lastName)

    let createdUid: string | null = null
    try {
      const authRecord = await adminAuth.createUser({
        email: cleanEmail,
        password: parsed.data.password,
        displayName: formatted.fullName,
        emailVerified: true,
        disabled: false,
      })
      createdUid = authRecord.uid
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code
      if (code === 'auth/email-already-exists') {
        return NextResponse.json(
          { error: 'An account with this email already exists.' },
          { status: 409 }
        )
      }
      throw err
    }

    try {
      const now = Timestamp.now()
      const batch = db.batch()

      batch.set(db.collection('users').doc(createdUid), {
        uid: createdUid,
        firstName: formatted.firstName,
        lastName: formatted.lastName,
        fullName: formatted.fullName,
        email: cleanEmail,
        phone: parsed.data.phone,
        role: 'mentor',
        status: 'active',
        emailVerified: true,
        dashboardUnlocked: false,
        disabled: false,
        createdAt: now,
      })

      batch.set(db.collection('mentors').doc(createdUid), {
        uid: createdUid,
        firstName: formatted.firstName,
        lastName: formatted.lastName,
        fullName: formatted.fullName,
        email: cleanEmail,
        phone: parsed.data.phone,
        experience: parsed.data.experience,
        ...(parsed.data.photoUrl ? { photoUrl: parsed.data.photoUrl } : {}),
        active: true,
        createdAt: now,
        updatedAt: now,
      })

      await batch.commit()

      return NextResponse.json(
        {
          mentor: {
            uid: createdUid,
            role: 'mentor',
            name: formatted.fullName,
            firstName: formatted.firstName,
            lastName: formatted.lastName,
            email: cleanEmail,
            whatsappNumber: parsed.data.phone,
            experience: parsed.data.experience,
            photoUrl: parsed.data.photoUrl,
            active: true,
            isFounder: false,
          },
        },
        { status: 201 }
      )
    } catch (err) {
      // Roll back Auth user if Firestore write fails so accounts never drift
      if (createdUid) {
        await adminAuth.deleteUser(createdUid).catch(() => {})
      }
      throw err
    }
  } catch (err) {
    return serverErrorResponse(err)
  }
}
