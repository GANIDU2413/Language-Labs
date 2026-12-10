import type { LabStatus, MentorFeedback } from '@/types'

const LAB_TIMEZONE = 'Asia/Colombo'

export const FEEDBACK_MIN_COUNT_FOR_AVERAGE = 3
export const FEEDBACK_MAX_COMMENT_LENGTH = 1000
export const FEEDBACK_RATE_LIMIT_WINDOW_MS = 60 * 1000
export const FEEDBACK_RATE_LIMIT_MAX_PER_WINDOW = 5

export function makeFeedbackDocId(
  labId: string,
  studentId: string,
  mentorId: string
): string {
  return `${labId}_${studentId}_${mentorId}`
}

export function validateFeedbackInput(
  rating: unknown,
  comment: unknown
):
  | { valid: true; rating: number; comment: string }
  | { valid: false; error: string } {
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return {
      valid: false,
      error: 'Please select a star rating from 1 to 5.',
    }
  }

  if (typeof comment !== 'string') {
    return { valid: false, error: 'Please enter a comment.' }
  }

  const trimmed = comment.trim()
  if (trimmed.length === 0) {
    return { valid: false, error: 'Comment cannot be empty.' }
  }
  if (trimmed.length > FEEDBACK_MAX_COMMENT_LENGTH) {
    return {
      valid: false,
      error: `Comment must be ${FEEDBACK_MAX_COMMENT_LENGTH} characters or fewer (currently ${trimmed.length}).`,
    }
  }

  return { valid: true, rating, comment: trimmed }
}

export function canStudentSubmitFeedback(params: {
  enrolledLabId?: string | null
  labStatus?: LabStatus | null
  labMentorId?: string | null
}): { allowed: true } | { allowed: false; reason: string } {
  const { enrolledLabId, labStatus, labMentorId } = params
  if (!enrolledLabId) {
    return { allowed: false, reason: 'You are not enrolled in a lab yet.' }
  }
  if (!labMentorId) {
    return {
      allowed: false,
      reason: 'Mentor not assigned yet.',
    }
  }
  if (labStatus === 'completed') {
    return {
      allowed: false,
      reason: 'This lab has ended; feedback can no longer be edited.',
    }
  }
  return { allowed: true }
}

function toColomboDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LAB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/**
 * Rounds a timestamp to the Monday of its Asia/Colombo week ("Week of YYYY-MM-DD")
 * so mentors never see exact submission dates/times that could identify a student.
 */
export function roundFeedbackDateToWeekLabel(date: Date): string {
  const ymd = toColomboDateString(date)
  const anchor = new Date(`${ymd}T12:00:00+05:30`)
  const wd = anchor.getUTCDay() // 0=Sun..6=Sat
  const offsetFromMonday = wd === 0 ? 6 : wd - 1
  anchor.setUTCDate(anchor.getUTCDate() - offsetFromMonday)
  return `Week of ${toColomboDateString(anchor)}`
}

export function evaluateFeedbackRateLimit(
  recentTimestampsMs: number[],
  nowMs: number
):
  | { allowed: true; updatedTimestamps: number[] }
  | { allowed: false; retryAfterSeconds: number; prunedTimestamps: number[] } {
  const cutoff = nowMs - FEEDBACK_RATE_LIMIT_WINDOW_MS
  const active = recentTimestampsMs
    .filter((ts) => Number.isFinite(ts) && ts > cutoff && ts <= nowMs + 5000)
    .sort((a, b) => a - b)

  if (active.length >= FEEDBACK_RATE_LIMIT_MAX_PER_WINDOW) {
    const oldest = active[0]
    const waitMs = Math.max(1000, oldest + FEEDBACK_RATE_LIMIT_WINDOW_MS - nowMs)
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(waitMs / 1000),
      prunedTimestamps: active,
    }
  }

  return {
    allowed: true,
    updatedTimestamps: [...active, nowMs],
  }
}

export interface AnonymousMentorFeedbackEntry {
  id: string
  labId: string
  labName: string
  rating: number
  comment: string
  weekLabel: string
}

export interface MentorLabFeedbackGroup {
  labId: string
  labName: string
  count: number
  averageRating: number | null
  averageHidden: boolean
  entries: AnonymousMentorFeedbackEntry[]
}

export interface FeedbackSourceEntry {
  id: string
  labId: string
  labName: string
  mentorId: string
  rating: number
  comment: string
  hiddenByAdmin?: boolean
  timestampMillis: number
}

function roundAvg(sum: number, count: number): number {
  return Math.round((sum / count) * 10) / 10
}

/**
 * Strips all student identity, excludes hidden feedback, rounds dates to week,
 * and hides any lab (or overall) average when fewer than FEEDBACK_MIN_COUNT_FOR_AVERAGE
 * visible entries exist so a single student cannot be identified.
 */
export function buildAnonymousMentorFeedbackView(
  entries: FeedbackSourceEntry[],
  mentorId: string
): {
  totalVisibleCount: number
  overallAverageRating: number | null
  overallAverageHidden: boolean
  labs: MentorLabFeedbackGroup[]
  items: AnonymousMentorFeedbackEntry[]
} {
  const visible = entries
    .filter((e) => e.mentorId === mentorId && e.hiddenByAdmin !== true)
    .sort((a, b) => b.timestampMillis - a.timestampMillis)

  const items: AnonymousMentorFeedbackEntry[] = visible.map((e) => ({
    id: e.id,
    labId: e.labId,
    labName: e.labName,
    rating: e.rating,
    comment: e.comment,
    weekLabel: roundFeedbackDateToWeekLabel(new Date(e.timestampMillis)),
  }))

  const byLab = new Map<
    string,
    { labId: string; labName: string; sum: number; entries: AnonymousMentorFeedbackEntry[] }
  >()

  visible.forEach((src, idx) => {
    const anon = items[idx]
    let group = byLab.get(src.labId)
    if (!group) {
      group = {
        labId: src.labId,
        labName: src.labName,
        sum: 0,
        entries: [],
      }
      byLab.set(src.labId, group)
    }
    group.sum += src.rating
    group.entries.push(anon)
  })

  const labs: MentorLabFeedbackGroup[] = Array.from(byLab.values())
    .map((g) => {
      const count = g.entries.length
      const hasEnough = count >= FEEDBACK_MIN_COUNT_FOR_AVERAGE
      return {
        labId: g.labId,
        labName: g.labName,
        count,
        averageRating: hasEnough ? roundAvg(g.sum, count) : null,
        averageHidden: !hasEnough,
        entries: g.entries,
      }
    })
    .sort((a, b) => a.labName.localeCompare(b.labName))

  const totalVisibleCount = visible.length
  const totalSum = visible.reduce((acc, e) => acc + e.rating, 0)
  const overallEnough = totalVisibleCount >= FEEDBACK_MIN_COUNT_FOR_AVERAGE

  return {
    totalVisibleCount,
    overallAverageRating: overallEnough ? roundAvg(totalSum, totalVisibleCount) : null,
    overallAverageHidden: totalVisibleCount > 0 && !overallEnough,
    labs,
    items,
  }
}

export interface FounderMentorAverageRow {
  mentorId: string
  visibleCount: number
  hiddenCount: number
  averageRating: number | null
}

/**
 * Computes per-mentor average ratings for the Founder dashboard,
 * strictly excluding entries marked hiddenByAdmin === true.
 */
export function computeFounderMentorAverages(
  entries: Pick<MentorFeedback, 'mentorId' | 'rating' | 'hiddenByAdmin'>[]
): FounderMentorAverageRow[] {
  const byMentor = new Map<
    string,
    { mentorId: string; sum: number; visibleCount: number; hiddenCount: number }
  >()

  for (const e of entries) {
    let acc = byMentor.get(e.mentorId)
    if (!acc) {
      acc = { mentorId: e.mentorId, sum: 0, visibleCount: 0, hiddenCount: 0 }
      byMentor.set(e.mentorId, acc)
    }
    if (e.hiddenByAdmin === true) {
      acc.hiddenCount += 1
    } else {
      acc.visibleCount += 1
      acc.sum += e.rating
    }
  }

  return Array.from(byMentor.values()).map((m) => ({
    mentorId: m.mentorId,
    visibleCount: m.visibleCount,
    hiddenCount: m.hiddenCount,
    averageRating:
      m.visibleCount > 0 ? roundAvg(m.sum, m.visibleCount) : null,
  }))
}
