import type {
  LeaveRequest,
  MentorSessionEffectiveStatus,
} from '@/types'

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/

export function isValidYmd(ymd: string): boolean {
  if (!YMD_REGEX.test(ymd)) return false
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

export function validateLeaveDateRange(
  startDate: string,
  endDate: string
): { valid: true; daysCount: number } | { valid: false; error: string } {
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) {
    return { valid: false, error: 'Use valid YYYY-MM-DD dates.' }
  }
  if (endDate < startDate) {
    return {
      valid: false,
      error: 'End date cannot be earlier than start date.',
    }
  }
  const startMs = new Date(`${startDate}T00:00:00+05:30`).getTime()
  const endMs = new Date(`${endDate}T00:00:00+05:30`).getTime()
  const daysCount = Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1
  if (daysCount > 60) {
    return {
      valid: false,
      error: 'A single leave request cannot exceed 60 days.',
    }
  }
  return { valid: true, daysCount }
}

export function doTimeIntervalsOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs
}

export function hasApprovedLeaveOnDate(
  leaves: Pick<LeaveRequest, 'mentorId' | 'status' | 'startDate' | 'endDate'>[],
  mentorId: string,
  dateYmd: string
): boolean {
  return leaves.some(
    (l) =>
      l.mentorId === mentorId &&
      l.status === 'approved' &&
      l.startDate <= dateYmd &&
      dateYmd <= l.endDate
  )
}

export interface SessionInterval {
  labId: string
  labName: string
  dateYmd: string
  startAtMs: number
  endAtMs: number
}

export function isSubstituteAvailableForSession(params: {
  candidateMentorId: string
  originalMentorId: string
  candidateActive: boolean
  targetSession: SessionInterval
  candidateScheduledSessions: SessionInterval[]
  approvedLeaves: Pick<
    LeaveRequest,
    'mentorId' | 'status' | 'startDate' | 'endDate'
  >[]
}): { available: true } | { available: false; reason: string } {
  const {
    candidateMentorId,
    originalMentorId,
    candidateActive,
    targetSession,
    candidateScheduledSessions,
    approvedLeaves,
  } = params

  if (!candidateActive) {
    return { available: false, reason: 'Mentor account is deactivated.' }
  }
  if (candidateMentorId === originalMentorId) {
    return {
      available: false,
      reason: 'Original mentor cannot substitute for themselves.',
    }
  }
  if (
    hasApprovedLeaveOnDate(
      approvedLeaves,
      candidateMentorId,
      targetSession.dateYmd
    )
  ) {
    return {
      available: false,
      reason: 'Mentor is on approved leave on this date.',
    }
  }

  for (const s of candidateScheduledSessions) {
    if (s.dateYmd !== targetSession.dateYmd) continue
    if (
      doTimeIntervalsOverlap(
        targetSession.startAtMs,
        targetSession.endAtMs,
        s.startAtMs,
        s.endAtMs
      )
    ) {
      return {
        available: false,
        reason: `Schedule conflict with ${s.labName} on ${s.dateYmd}.`,
      }
    }
  }

  return { available: true }
}

export interface MonthlyMentorTotals {
  mentorId: string
  mentorName: string
  monthYmd: string // YYYY-MM
  totalSessions: number
  onTime: number
  late: number
  absent: number
  onLeave: number
  substituted: number
  notHeld: number
  totalLateMinutes: number
}

export function computeMonthlyMentorTotals(
  rows: {
    mentorId: string
    mentorName: string
    sessionDate: string
    effectiveStatus: MentorSessionEffectiveStatus
    lateMinutes: number
  }[]
): MonthlyMentorTotals[] {
  const byKey = new Map<string, MonthlyMentorTotals>()

  for (const row of rows) {
    const monthYmd = row.sessionDate.slice(0, 7)
    const key = `${row.mentorId}__${monthYmd}`
    let acc = byKey.get(key)
    if (!acc) {
      acc = {
        mentorId: row.mentorId,
        mentorName: row.mentorName,
        monthYmd,
        totalSessions: 0,
        onTime: 0,
        late: 0,
        absent: 0,
        onLeave: 0,
        substituted: 0,
        notHeld: 0,
        totalLateMinutes: 0,
      }
      byKey.set(key, acc)
    }

    acc.totalSessions += 1
    if (row.effectiveStatus === 'on_time') acc.onTime += 1
    else if (row.effectiveStatus === 'late') {
      acc.late += 1
      acc.totalLateMinutes += row.lateMinutes || 0
    } else if (row.effectiveStatus === 'absent') acc.absent += 1
    else if (row.effectiveStatus === 'on_leave') acc.onLeave += 1
    else if (row.effectiveStatus === 'substituted') {
      acc.substituted += 1
      acc.totalLateMinutes += row.lateMinutes || 0
    } else if (row.effectiveStatus === 'not_held') acc.notHeld += 1
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (b.monthYmd !== a.monthYmd) return b.monthYmd.localeCompare(a.monthYmd)
    return a.mentorName.localeCompare(b.mentorName)
  })
}
