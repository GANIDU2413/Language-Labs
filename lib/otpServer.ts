import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const OTP_EXPIRY_MINUTES = 10
export const OTP_MAX_VERIFY_ATTEMPTS = 5
export const OTP_RATE_WINDOW_MS = 10 * 60 * 1000 // 10 minutes
export const OTP_MAX_SENDS_PER_EMAIL = 5
export const OTP_MAX_SENDS_PER_IP = 15

const ipSendTimestamps = new Map<string, number[]>()

export function generateSecureOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0')
}

export function generateOtpSalt(): string {
  return randomBytes(16).toString('hex')
}

export function hashOtpCode(email: string, code: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${email}:${code}`).digest('hex')
}

export function verifyOtpHash(
  email: string,
  code: string,
  salt: string,
  expectedHash: string
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false
  const actualHex = hashOtpCode(email, code, salt)
  const actualBuf = Buffer.from(actualHex, 'hex')
  const expectedBuf = Buffer.from(expectedHash, 'hex')
  if (actualBuf.length !== expectedBuf.length) return false
  return timingSafeEqual(actualBuf, expectedBuf)
}

export function getRequestClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown'
}

export function pruneRecentTimestamps(
  timestamps: unknown,
  now = Date.now()
): number[] {
  if (!Array.isArray(timestamps)) return []
  const cutoff = now - OTP_RATE_WINDOW_MS
  return timestamps.filter(
    (t): t is number => typeof t === 'number' && Number.isFinite(t) && t > cutoff
  )
}

export function checkOtpIpRateLimit(ip: string): boolean {
  const now = Date.now()
  if (ipSendTimestamps.size > 1000) {
    for (const [key, hits] of ipSendTimestamps.entries()) {
      const fresh = pruneRecentTimestamps(hits, now)
      if (fresh.length === 0) ipSendTimestamps.delete(key)
      else ipSendTimestamps.set(key, fresh)
    }
  }

  const recent = pruneRecentTimestamps(ipSendTimestamps.get(ip), now)
  if (recent.length >= OTP_MAX_SENDS_PER_IP) {
    ipSendTimestamps.set(ip, recent)
    return false
  }
  recent.push(now)
  ipSendTimestamps.set(ip, recent)
  return true
}
