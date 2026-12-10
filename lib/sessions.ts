import type { MentorSessionEffectiveStatus, Weekday } from '@/types'

const LAB_TIMEZONE = 'Asia/Colombo'
export const CHECK_IN_EARLY_WINDOW_MINUTES = 30

function toColomboDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LAB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function colomboWeekday(dateYmd: string): Weekday {
  const d = new Date(`${dateYmd}T12:00:00+05:30`)
  return d.getUTCDay() as Weekday
}

export interface CheckInWindowResult {
  canCheckIn: boolean
  reason?: 'too_early' | 'ended'
  opensAt: Date
  closesAt: Date
}

/**
 * Evaluates whether the check-in button/endpoint is open for a session.
 * Allowed window: [startAt - 30 minutes, endAt].
 */
export function evaluateCheckInWindow(
  sessionStartAt: Date,
  sessionEndAt: Date,
  now: Date
): CheckInWindowResult {
  const opensAt = new Date(
    sessionStartAt.getTime() - CHECK_IN_EARLY_WINDOW_MINUTES * 60 * 1000
  )
  const closesAt = sessionEndAt

  if (now.getTime() < opensAt.getTime()) {
    return { canCheckIn: false, reason: 'too_early', opensAt, closesAt }
  }
  if (now.getTime() > closesAt.getTime()) {
    return { canCheckIn: false, reason: 'ended', opensAt, closesAt }
  }
  return { canCheckIn: true, opensAt, closesAt }
}

/**
 * Computes check-in status and minutes late relative to scheduled session start.
 * Checks in after sessionStartAt => 'late' with ceil(diffMinutes >= 1); otherwise 'on_time'.
 */
export function computeCheckInStatus(
  sessionStartAt: Date,
  checkInAt: Date
): { status: 'on_time' | 'late'; lateMinutes: number } {
  const diffMs = checkInAt.getTime() - sessionStartAt.getTime()
  if (diffMs > 0) {
    return {
      status: 'late',
      lateMinutes: Math.max(1, Math.ceil(diffMs / 60000)),
    }
  }
  return { status: 'on_time', lateMinutes: 0 }
}

/**
 * Optional check-out is enabled once the session reaches its end (or during the
 * session's remaining day in Asia/Colombo) after check-in, if not already checked out.
 */
export function canMentorCheckOut(params: {
  sessionDateYmd: string
  sessionEndAt: Date
  now: Date
  hasCheckedIn: boolean
  hasCheckedOut: boolean
}): boolean {
  const { sessionDateYmd, sessionEndAt, now, hasCheckedIn, hasCheckedOut } = params
  if (!hasCheckedIn || hasCheckedOut) return false
  if (toColomboDateString(now) !== sessionDateYmd) return false
  return now.getTime() >= sessionEndAt.getTime()
}

/**
 * Resolves the effective display status for a mentor session on read.
 */
export function resolveMentorSessionStatus(params: {
  sessionStartAt: Date
  sessionEndAt: Date
  now: Date
  checkInRecord?: { status: 'on_time' | 'late' | 'absent' } | null
  overrideResolution?: 'substituted' | 'not_held' | null
  isSubstituteViewing?: boolean
}): MentorSessionEffectiveStatus {
  const {
    sessionStartAt,
    sessionEndAt,
    now,
    checkInRecord,
    overrideResolution,
    isSubstituteViewing = false,
  } = params

  if (overrideResolution === 'not_held') {
    return 'not_held'
  }
  if (overrideResolution === 'substituted' && !isSubstituteViewing) {
    return 'on_leave'
  }
  if (checkInRecord) {
    return checkInRecord.status
  }
  if (now.getTime() > sessionEndAt.getTime()) {
    return 'absent'
  }
  const window = evaluateCheckInWindow(sessionStartAt, sessionEndAt, now)
  if (window.canCheckIn) {
    return 'open'
  }
  return 'upcoming'
}

/**
 * Returns the Monday..Sunday YYYY-MM-DD range containing `now` in Asia/Colombo.
 */
export function getCurrentWeekBoundsColombo(now: Date): {
  weekStartYmd: string
  weekEndYmd: string
} {
  const todayYmd = toColomboDateString(now)
  const wd = colomboWeekday(todayYmd) // 0=Sun .. 6=Sat
  const offsetFromMonday = wd === 0 ? 6 : wd - 1

  const anchor = new Date(`${todayYmd}T12:00:00+05:30`)
  const start = new Date(anchor)
  start.setUTCDate(start.getUTCDate() - offsetFromMonday)

  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + 6)

  return {
    weekStartYmd: toColomboDateString(start),
    weekEndYmd: toColomboDateString(end),
  }
}

export function isValidZoomUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}
