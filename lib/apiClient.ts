'use client'

import { auth } from '@/lib/firebase'

export class ApiError extends Error {
  status: number
  data: unknown

  constructor(message: string, status: number, data?: unknown) {
    super(message)
    this.status = status
    this.data = data
  }
}

/**
 * Authenticated fetch wrapper that attaches the current user's Firebase ID token.
 */
export async function apiFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const currentUser = auth.currentUser
  if (!currentUser) {
    throw new ApiError('You must be signed in to perform this action.', 401)
  }

  const token = await currentUser.getIdToken()
  const headers = new Headers(options.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(url, {
    ...options,
    headers,
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`
    throw new ApiError(msg, res.status, data)
  }

  return data as T
}
