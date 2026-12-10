import { getApps, initializeApp, cert, type App } from 'firebase-admin/app'
import type { Auth } from 'firebase-admin/auth'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { NextResponse } from 'next/server'
import type { User } from '@/types'

export class ServerAuthError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function parseServiceAccountKey(): Record<string, unknown> | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()
  if (!raw) return null
  const jsonText = raw.startsWith('{')
    ? raw
    : Buffer.from(raw, 'base64').toString('utf8')
  return JSON.parse(jsonText) as Record<string, unknown>
}

const STRICT_APP_NAME = 'language-labs-admin-strict'

function getAdminApp(): App | null {
  const apps = getApps()
  const strict = apps.find((a) => a.name === STRICT_APP_NAME)
  if (strict) return strict
  const defaultApp = apps.find((a) => a.name === '[DEFAULT]')
  if (defaultApp && process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()) {
    return defaultApp
  }

  try {
    const parsed = parseServiceAccountKey()
    if (parsed) {
      return initializeApp(
        {
          credential: cert(parsed),
          projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
          storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
        },
        apps.length > 0 ? STRICT_APP_NAME : undefined
      )
    }
  } catch (err) {
    console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY:', err)
  }

  if (defaultApp) return defaultApp

  try {
    return initializeApp({
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    })
  } catch (err) {
    console.warn('Firebase Admin SDK fallback initialization note:', err)
    return null
  }
}

/**
 * Strictly requires FIREBASE_SERVICE_ACCOUNT_KEY to be configured.
 * Throws a 500 ServerAuthError rather than falling back to unprotected access.
 */
export function getStrictAdminApp(): App {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()) {
    throw new ServerAuthError(
      'Server configuration error: FIREBASE_SERVICE_ACCOUNT_KEY is not configured.',
      500
    )
  }

  const existing = getApps().find((a) => a.name === STRICT_APP_NAME)
  if (existing) return existing

  let parsed: Record<string, unknown> | null = null
  try {
    parsed = parseServiceAccountKey()
  } catch {
    throw new ServerAuthError(
      'Server configuration error: FIREBASE_SERVICE_ACCOUNT_KEY is invalid JSON or base64.',
      500
    )
  }

  if (!parsed) {
    throw new ServerAuthError(
      'Server configuration error: FIREBASE_SERVICE_ACCOUNT_KEY is not configured.',
      500
    )
  }

  return initializeApp(
    {
      credential: cert(parsed),
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    },
    STRICT_APP_NAME
  )
}

export function getAdminStorageBucket() {
  const bucketName = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim()
  if (!bucketName) {
    throw new ServerAuthError(
      'Server configuration error: NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET is not configured.',
      500
    )
  }
  return getStorage(getStrictAdminApp()).bucket(bucketName)
}

/** Delete an object from Firebase Storage if it exists; ignores missing-file errors. */
export async function deleteAdminStorageFile(
  storagePath?: string | null
): Promise<void> {
  if (!storagePath) return
  try {
    const bucket = getAdminStorageBucket()
    await bucket.file(storagePath).delete({ ignoreNotFound: true })
  } catch (err) {
    console.warn(`Failed to delete storage file ${storagePath}:`, err)
  }
}

export function getAdminFirestore(): Firestore {
  return getFirestore(getStrictAdminApp())
}

export async function getAdminAuth(): Promise<Auth | null> {
  const app = getAdminApp()
  if (!app) return null
  try {
    const { getAuth } = await import('firebase-admin/auth')
    return getAuth(app)
  } catch (err) {
    console.warn('Firebase Admin Auth unavailable:', err)
    return null
  }
}

export interface VerifiedSession {
  uid: string
  email?: string
  authTime: number
  user: User
  db: Firestore
}

export async function getStrictAdminAuth(): Promise<Auth> {
  const { getAuth } = await import('firebase-admin/auth')
  return getAuth(getStrictAdminApp())
}

/**
 * Verify the caller's Firebase ID token (Authorization: Bearer <token>) and load
 * their Firestore user document. Fails closed if the key, token, or profile is missing.
 */
export async function verifyRequestUser(
  request: Request
): Promise<VerifiedSession> {
  const app = getStrictAdminApp()
  const { getAuth } = await import('firebase-admin/auth')
  const auth = getAuth(app)
  const db = getFirestore(app)

  const header = request.headers.get('authorization') ?? ''
  const match = header.match(/^Bearer\s+(.+)$/i)
  const token = match?.[1]?.trim()

  if (!token) {
    throw new ServerAuthError('Authentication required.', 401)
  }

  let decoded: { uid: string; email?: string; auth_time?: number }
  try {
    decoded = await auth.verifyIdToken(token)
  } catch (err) {
    console.warn('[API Auth] verifyIdToken failed:', err)
    throw new ServerAuthError('Invalid or expired session token.', 401)
  }

  const userSnap = await db.collection('users').doc(decoded.uid).get()
  if (!userSnap.exists) {
    throw new ServerAuthError('User profile not found.', 403)
  }

  const user = { ...(userSnap.data() as User), uid: userSnap.id }
  if (user.disabled) {
    throw new ServerAuthError('This account has been disabled.', 403)
  }

  return {
    uid: decoded.uid,
    email: decoded.email ?? user.email,
    authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : 0,
    user,
    db,
  }
}

export async function requireAdminUser(
  request: Request
): Promise<VerifiedSession> {
  const session = await verifyRequestUser(request)
  if (session.user.role !== 'admin') {
    throw new ServerAuthError('Admin access required.', 403)
  }
  return session
}

export async function requireMentorOrAdmin(
  request: Request
): Promise<VerifiedSession> {
  const session = await verifyRequestUser(request)
  if (session.user.role !== 'mentor' && session.user.role !== 'admin') {
    throw new ServerAuthError('Mentor or Founder access required.', 403)
  }
  return session
}

export async function requireEnrolledStudent(
  request: Request
): Promise<VerifiedSession> {
  const session = await verifyRequestUser(request)
  if (
    session.user.role !== 'student' ||
    session.user.status !== 'enrolled' ||
    !session.user.dashboardUnlocked
  ) {
    throw new ServerAuthError(
      'Enrolled student access required.',
      403
    )
  }
  return session
}

export function serverErrorResponse(err: unknown): NextResponse {
  if (err instanceof ServerAuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  console.error('[API Error]', err)
  return NextResponse.json(
    { error: 'An unexpected server error occurred.' },
    { status: 500 }
  )
}

export async function deleteFirebaseAuthUser(
  uid: string
): Promise<{ success: boolean; error?: string }> {
  const auth = await getAdminAuth()
  if (!auth) {
    return {
      success: false,
      error: 'Firebase Admin Auth is not configured on the server.',
    }
  }

  try {
    await auth.deleteUser(uid)
    return { success: true }
  } catch (err: unknown) {
    const errorObj = err as { code?: string; message?: string }
    if (errorObj?.code === 'auth/user-not-found') {
      return { success: true }
    }
    console.warn(`Admin SDK deleteUser failed for uid ${uid}:`, errorObj?.message || err)
    return {
      success: false,
      error: errorObj?.message || 'Could not delete user from Firebase Auth.',
    }
  }
}

export async function setFirebaseAuthUserDisabled(
  uid: string,
  disabled: boolean
): Promise<{ success: boolean; error?: string }> {
  const auth = await getAdminAuth()
  if (!auth) {
    return {
      success: false,
      error: 'Firebase Admin Auth is not configured on the server.',
    }
  }

  try {
    await auth.updateUser(uid, { disabled })
    return { success: true }
  } catch (err: unknown) {
    const errorObj = err as { code?: string; message?: string }
    if (errorObj?.code === 'auth/user-not-found') {
      return { success: false, error: 'User not found in Firebase Auth.' }
    }
    console.warn(`Admin SDK updateUser disabled failed for uid ${uid}:`, errorObj?.message || err)
    return {
      success: false,
      error: errorObj?.message || 'Could not update user disabled state in Firebase Auth.',
    }
  }
}
