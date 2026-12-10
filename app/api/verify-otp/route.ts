import { NextResponse } from 'next/server'
import { FieldValue, type Timestamp } from 'firebase-admin/firestore'
import { getAdminFirestore } from '@/lib/firebase-admin'
import { OTP_MAX_VERIFY_ATTEMPTS, verifyOtpHash } from '@/lib/otpServer'
import { sanitizeEmail } from '@/lib/resend'
import { isOTPExpired } from '@/lib/utils'

interface StoredOtpDoc {
  email?: string
  codeHash?: string
  salt?: string
  expiresAt?: Timestamp
  used?: boolean
  attempts?: number
  maxAttempts?: number
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const { email, code } = body as { email?: unknown; code?: unknown }

    if (typeof email !== 'string' || typeof code !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Email and code are required' },
        { status: 400 }
      )
    }

    const cleanEmail = sanitizeEmail(email)
    const cleanCode = code.trim()
    if (!cleanEmail || !cleanCode) {
      return NextResponse.json(
        { success: false, error: 'Email and code are required' },
        { status: 400 }
      )
    }

    const db = getAdminFirestore()
    const otpRef = db.collection('otpCodes').doc(cleanEmail)
    const snap = await otpRef.get()

    if (!snap.exists) {
      return NextResponse.json(
        { success: false, error: 'No OTP found' },
        { status: 404 }
      )
    }

    const otp = snap.data() as StoredOtpDoc
    if (otp.used) {
      await otpRef.delete().catch(() => {})
      return NextResponse.json(
        { success: false, error: 'No OTP found' },
        { status: 404 }
      )
    }

    if (!otp.expiresAt || isOTPExpired(otp.expiresAt.toDate())) {
      await otpRef.delete().catch(() => {})
      return NextResponse.json(
        { success: false, error: 'OTP expired' },
        { status: 400 }
      )
    }

    const attempts = typeof otp.attempts === 'number' ? otp.attempts : 0
    const maxAttempts =
      typeof otp.maxAttempts === 'number'
        ? otp.maxAttempts
        : OTP_MAX_VERIFY_ATTEMPTS

    if (attempts >= maxAttempts) {
      await otpRef.delete().catch(() => {})
      return NextResponse.json(
        {
          success: false,
          error: 'Too many failed attempts. Please request a new code.',
        },
        { status: 429 }
      )
    }

    const valid =
      typeof otp.codeHash === 'string' &&
      typeof otp.salt === 'string' &&
      verifyOtpHash(cleanEmail, cleanCode, otp.salt, otp.codeHash)

    if (!valid) {
      const nextAttempts = attempts + 1
      if (nextAttempts >= maxAttempts) {
        await otpRef.delete().catch(() => {})
      } else {
        await otpRef.update({ attempts: FieldValue.increment(1) })
      }
      return NextResponse.json(
        { success: false, error: 'Invalid code' },
        { status: 400 }
      )
    }

    await otpRef.delete()
    return NextResponse.json({ success: true, verified: true })
  } catch (err) {
    console.error('[API verify-otp Error]', err)
    return NextResponse.json(
      { success: false, error: 'Verification failed. Please try again.' },
      { status: 500 }
    )
  }
}
