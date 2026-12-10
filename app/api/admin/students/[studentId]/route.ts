import { NextResponse } from 'next/server'
import {
  deleteFirebaseAuthUser,
  requireAdminUser,
  serverErrorResponse,
  setFirebaseAuthUserDisabled,
} from '@/lib/firebase-admin'

interface RouteContext {
  params: Promise<{ studentId: string }>
}

/**
 * DELETE: Permanently delete a student's Firebase Auth account and server-locked OTP codes.
 */
export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { studentId } = await context.params
    if (!studentId) {
      return NextResponse.json(
        { error: 'Missing studentId parameter' },
        { status: 400 }
      )
    }

    let email = ''
    try {
      const body = await request.json()
      if (body?.email) email = String(body.email).trim().toLowerCase()
    } catch {
      // Body may be empty
    }

    // 1. Delete Firebase Auth user account
    const authResult = await deleteFirebaseAuthUser(studentId)

    // 2. Clean up server-restricted OTP codes for the student's email via Admin SDK
    if (email) {
      try {
        await db.collection('otpCodes').doc(email).delete()
      } catch (err) {
        console.warn(`Could not delete otpCode for ${email}:`, err)
      }
    }

    return NextResponse.json({
      success: true,
      authDeleted: authResult.success,
      authNote: authResult.error ?? null,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

/**
 * PATCH: Disable or enable a student's Firebase Auth account.
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    await requireAdminUser(request)
    const { studentId } = await context.params
    if (!studentId) {
      return NextResponse.json(
        { error: 'Missing studentId parameter' },
        { status: 400 }
      )
    }

    const body = await request.json()
    const disabled = Boolean(body?.disabled)

    // Update Firebase Auth user disabled state
    const authResult = await setFirebaseAuthUserDisabled(studentId, disabled)

    return NextResponse.json({
      success: true,
      disabled,
      authUpdated: authResult.success,
      authNote: authResult.error ?? null,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
