import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { getAdminFirestore } from '@/lib/firebase-admin'
import {
  checkOtpIpRateLimit,
  generateOtpSalt,
  generateSecureOtp,
  getRequestClientIp,
  hashOtpCode,
  OTP_EXPIRY_MINUTES,
  OTP_MAX_SENDS_PER_EMAIL,
  OTP_MAX_VERIFY_ATTEMPTS,
  pruneRecentTimestamps,
} from '@/lib/otpServer'
import {
  isValidEmail,
  ResendDeliveryError,
  sanitizeEmail,
  sendOTPEmail,
} from '@/lib/resend'
import { formatName } from '@/lib/utils'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const rawEmail = typeof body.email === 'string' ? body.email : ''
    const cleanEmail = sanitizeEmail(rawEmail)

    if (!isValidEmail(cleanEmail)) {
      return NextResponse.json(
        {
          error: 'A valid email address is required',
          code: 'invalid_email',
        },
        { status: 400 }
      )
    }

    const clientIp = getRequestClientIp(request)
    if (!checkOtpIpRateLimit(clientIp)) {
      return NextResponse.json(
        {
          error: 'Too many verification requests. Please wait a few minutes and try again.',
          code: 'rate_limited',
        },
        { status: 429 }
      )
    }

    const db = getAdminFirestore()
    const otpRef = db.collection('otpCodes').doc(cleanEmail)
    const nowMs = Date.now()
    const existingSnap = await otpRef.get()
    const recentEmailSends = existingSnap.exists
      ? pruneRecentTimestamps(existingSnap.data()?.sendTimestamps, nowMs)
      : []

    if (recentEmailSends.length >= OTP_MAX_SENDS_PER_EMAIL) {
      return NextResponse.json(
        {
          error: 'Too many verification code requests for this email. Please wait a few minutes.',
          code: 'rate_limited',
        },
        { status: 429 }
      )
    }

    const firstName =
      typeof body.firstName === 'string' && body.firstName.trim().length > 0
        ? formatName(body.firstName)
        : 'there'

    const code = generateSecureOtp()
    const salt = generateOtpSalt()
    const codeHash = hashOtpCode(cleanEmail, code, salt)
    const expiresAt = Timestamp.fromDate(
      new Date(nowMs + OTP_EXPIRY_MINUTES * 60 * 1000)
    )

    // Store only a salted SHA-256 hash — never the plain OTP code
    await otpRef.set({
      email: cleanEmail,
      codeHash,
      salt,
      expiresAt,
      attempts: 0,
      maxAttempts: OTP_MAX_VERIFY_ATTEMPTS,
      sendTimestamps: [...recentEmailSends, nowMs],
      createdAt: Timestamp.now(),
    })

    let result
    try {
      result = await sendOTPEmail(cleanEmail, firstName, code)
    } catch (emailErr) {
      // Do not leave a usable code behind if email delivery fails
      await otpRef.delete().catch(() => {})
      throw emailErr
    }

    return NextResponse.json({
      success: true,
      sandbox: result.sandbox ?? false,
      relayedTo: result.relayedTo,
      warning: result.warning,
    })
  } catch (err) {
    console.error('[API send-otp Error]', err)

    const statusCode = err instanceof ResendDeliveryError ? err.statusCode : 500
    const errorName =
      err instanceof ResendDeliveryError ? err.errorName : 'internal_error'

    return NextResponse.json(
      {
        error: 'Could not send the verification code. Please try again.',
        code: errorName,
        statusCode,
        isSandboxRestriction:
          err instanceof ResendDeliveryError
            ? err.isSandboxRestriction
            : false,
      },
      { status: statusCode }
    )
  }
}
