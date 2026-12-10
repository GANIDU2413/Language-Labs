import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import {
  getStrictAdminAuth,
  requireMentorOrAdmin,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import { formatFullName } from '@/lib/utils'

const REAUTH_MAX_AGE_SECONDS = 5 * 60

const updateProfileSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+94|0)7\d{8}$|^\+?\d{9,15}$/,
      'Enter a valid WhatsApp number (e.g. 0771234567)'
    ),
  experience: z.string().trim().min(3, 'Experience is required'),
  photoUrl: z.string().trim().url('Invalid photo URL').optional(),
})

const updateEmailSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
})

export async function GET(request: Request) {
  try {
    const { uid, db } = await requireMentorOrAdmin(request)
    const mentor = await getUnifiedMentorById(db, uid)
    if (!mentor) {
      return NextResponse.json(
        { error: 'Mentor profile not found.' },
        { status: 404 }
      )
    }
    return NextResponse.json({ mentor })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireMentorOrAdmin(request)
    const { uid, user, authTime, db } = session
    const body = await request.json().catch(() => ({}))

    // Branch 1: Email update (requires recent re-authentication)
    if (typeof body?.email === 'string' && !body?.firstName) {
      const parsed = updateEmailSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message ?? 'Invalid email' },
          { status: 400 }
        )
      }

      const nowSeconds = Math.floor(Date.now() / 1000)
      if (!authTime || nowSeconds - authTime > REAUTH_MAX_AGE_SECONDS) {
        return NextResponse.json(
          {
            error:
              'Recent re-authentication is required before changing your email.',
            requiresReauth: true,
          },
          { status: 401 }
        )
      }

      const cleanEmail = parsed.data.email.toLowerCase()
      const adminAuth = await getStrictAdminAuth()

      try {
        await adminAuth.updateUser(uid, {
          email: cleanEmail,
          emailVerified: true,
        })
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code
        if (code === 'auth/email-already-exists') {
          return NextResponse.json(
            { error: 'That email address is already in use.' },
            { status: 409 }
          )
        }
        throw err
      }

      const now = Timestamp.now()
      const batch = db.batch()
      batch.update(db.collection('users').doc(uid), { email: cleanEmail })
      if (user.role === 'mentor') {
        batch.update(db.collection('mentors').doc(uid), {
          email: cleanEmail,
          updatedAt: now,
        })
      }
      await batch.commit()

      const mentor = await getUnifiedMentorById(db, uid)
      return NextResponse.json({ success: true, mentor })
    }

    // Branch 2: Profile fields update (own record only)
    const parsed = updateProfileSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid profile data' },
        { status: 400 }
      )
    }

    const formatted = formatFullName(parsed.data.firstName, parsed.data.lastName)
    const adminAuth = await getStrictAdminAuth()
    await adminAuth
      .updateUser(uid, { displayName: formatted.fullName })
      .catch(() => {})

    const now = Timestamp.now()
    const batch = db.batch()

    batch.update(db.collection('users').doc(uid), {
      firstName: formatted.firstName,
      lastName: formatted.lastName,
      fullName: formatted.fullName,
      phone: parsed.data.phone,
    })

    if (user.role === 'admin') {
      batch.set(
        db.collection('admins').doc('profile'),
        {
          firstName: formatted.firstName,
          lastName: formatted.lastName,
          whatsappNumber: parsed.data.phone,
          experience: parsed.data.experience,
          ...(parsed.data.photoUrl ? { photoUrl: parsed.data.photoUrl } : {}),
        },
        { merge: true }
      )
    } else {
      batch.update(db.collection('mentors').doc(uid), {
        firstName: formatted.firstName,
        lastName: formatted.lastName,
        fullName: formatted.fullName,
        phone: parsed.data.phone,
        experience: parsed.data.experience,
        photoUrl: parsed.data.photoUrl
          ? parsed.data.photoUrl
          : FieldValue.delete(),
        updatedAt: now,
      })
    }

    await batch.commit()

    const mentor = await getUnifiedMentorById(db, uid)
    return NextResponse.json({ success: true, mentor })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
