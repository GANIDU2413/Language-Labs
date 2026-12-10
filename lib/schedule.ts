import type { Lab, Weekday } from '@/types'

export const LAB_TIMEZONE = 'Asia/Colombo' as const
export const MENTOR_LAB_MIN_START_GAP_WEEKS = 9
export const CHECK_IN_EARLY_WINDOW_MINUTES = 30

export interface StructuredSchedule {
  daysOfWeek: Weekday[]
  startTime: string // 24-hour "HH:mm"
  endTime: string // 24-hour "HH:mm"
}

export const WEEKDAY_OPTIONS: { value: Weekday; label: string; plural: string }[] = [
  { value: 1, label: 'Monday', plural: 'Mondays' },
  { value: 2, label: 'Tuesday', plural: 'Tuesdays' },
  { value: 3, label: 'Wednesday', plural: 'Wednesdays' },
  { value: 4, label: 'Thursday', plural: 'Thursdays' },
  { value: 5, label: 'Friday', plural: 'Fridays' },
  { value: 6, label: 'Saturday', plural: 'Saturdays' },
  { value: 0, label: 'Sunday', plural: 'Sundays' },
]

const WEEKDAY_PLURAL_BY_VALUE: Record<Weekday, string> = {
  0: 'Sundays',
  1: 'Mondays',
  2: 'Tuesdays',
  3: 'Wednesdays',
  4: 'Thursdays',
  5: 'Fridays',
  6: 'Saturdays',
}

const WEEKDAY_NAME_MAP: Record<string, Weekday> = {
  sun: 0,
  sunday: 0,
  sundays: 0,
  mon: 1,
  monday: 1,
  mondays: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  tuesdays: 2,
  wed: 3,
  wednesday: 3,
  wednesdays: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  thursdays: 4,
  fri: 5,
  friday: 5,
  fridays: 5,
  sat: 6,
  saturday: 6,
  saturdays: 6,
}

const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValid24HourTime(value: string): boolean {
  return TIME_24H_REGEX.test(value)
}

export function timeToMinutes(hhmm: string): number {
  const match = hhmm.match(TIME_24H_REGEX)
  if (!match) return -1
  return Number(match[1]) * 60 + Number(match[2])
}

export function formatTime12Hour(hhmm: string): string {
  const mins = timeToMinutes(hhmm)
  if (mins < 0) return hhmm
  const hour24 = Math.floor(mins / 60)
  const minute = mins % 60
  const period = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`
}

/**
 * Formats a structured schedule into the human-readable Class Schedule string,
 * e.g. "Tuesdays and Thursdays, 6:00 PM — 7:30 PM".
 */
export function formatScheduleDisplay(schedule: StructuredSchedule): string {
  const sortedDays = sortWeekdays(schedule.daysOfWeek)
  const dayNames = sortedDays.map((d) => WEEKDAY_PLURAL_BY_VALUE[d])
  let daysText = ''
  if (dayNames.length === 1) {
    daysText = dayNames[0]
  } else if (dayNames.length === 2) {
    daysText = `${dayNames[0]} and ${dayNames[1]}`
  } else if (dayNames.length > 2) {
    daysText = `${dayNames.slice(0, -1).join(', ')}, and ${dayNames[dayNames.length - 1]}`
  }
  return `${daysText}, ${formatTime12Hour(schedule.startTime)} — ${formatTime12Hour(schedule.endTime)}`
}

/** Sort weekdays Mon..Sun for consistent display */
export function sortWeekdays(days: Weekday[]): Weekday[] {
  const order: Record<Weekday, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 0: 7 }
  return Array.from(new Set(days)).sort((a, b) => order[a] - order[b])
}

function parseSingleTimeToken(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/\./g, '')
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!match) return null
  let hour = Number(match[1])
  const minute = match[2] ? Number(match[2]) : 0
  const meridiem = match[3]

  if (minute < 0 || minute > 59) return null

  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    if (meridiem === 'pm' && hour !== 12) hour += 12
    if (meridiem === 'am' && hour === 12) hour = 0
  } else {
    if (hour < 0 || hour > 23) return null
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/**
 * Best-effort parser for legacy free-text `schedule` strings.
 * Returns null if the weekdays or start/end time cannot be parsed unambiguously
 * (never guesses).
 */
export function parseLegacySchedule(scheduleText: string): StructuredSchedule | null {
  if (!scheduleText || typeof scheduleText !== 'string') return null

  // Extract weekdays from words
  const tokens = scheduleText
    .toLowerCase()
    .replace(/[,/&]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

  const foundDays: Weekday[] = []
  for (const token of tokens) {
    const day = WEEKDAY_NAME_MAP[token]
    if (day !== undefined && !foundDays.includes(day)) {
      foundDays.push(day)
    }
  }
  if (foundDays.length === 0) return null

  // Match a time range such as "6:00 PM — 7:30 PM", "6pm - 7:30pm", "18:00-19:30"
  const rangeMatch = scheduleText.match(
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:—|–|-|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i
  )
  if (!rangeMatch) return null

  const startStr = rangeMatch[1].trim()
  const endStr = rangeMatch[2].trim()

  // If end has am/pm and start doesn't (e.g. "6:00 - 7:30 PM"), do NOT guess
  // unless both have meridiem or both are 24h without meridiem.
  const startHasMeridiem = /(?:am|pm)$/i.test(startStr)
  const endHasMeridiem = /(?:am|pm)$/i.test(endStr)
  if (startHasMeridiem !== endHasMeridiem) {
    return null
  }

  const startTime = parseSingleTimeToken(startStr)
  const endTime = parseSingleTimeToken(endStr)
  if (!startTime || !endTime) return null
  if (timeToMinutes(startTime) >= timeToMinutes(endTime)) return null

  return {
    daysOfWeek: sortWeekdays(foundDays),
    startTime,
    endTime,
  }
}

export interface ResolvedLabSchedule {
  schedule: StructuredSchedule | null
  needsReview: boolean
  source: 'structured' | 'parsed' | 'unparseable'
}

/**
 * Resolves a lab's structured schedule, preferring explicit structured fields
 * and falling back to parsing the legacy `schedule` string.
 */
export function resolveLabSchedule(lab: {
  schedule?: string
  scheduleDays?: Weekday[]
  scheduleStartTime?: string
  scheduleEndTime?: string
}): ResolvedLabSchedule {
  if (
    Array.isArray(lab.scheduleDays) &&
    lab.scheduleDays.length > 0 &&
    lab.scheduleStartTime &&
    lab.scheduleEndTime &&
    isValid24HourTime(lab.scheduleStartTime) &&
    isValid24HourTime(lab.scheduleEndTime) &&
    timeToMinutes(lab.scheduleStartTime) < timeToMinutes(lab.scheduleEndTime)
  ) {
    return {
      schedule: {
        daysOfWeek: sortWeekdays(lab.scheduleDays),
        startTime: lab.scheduleStartTime,
        endTime: lab.scheduleEndTime,
      },
      needsReview: false,
      source: 'structured',
    }
  }

  const parsed = parseLegacySchedule(lab.schedule ?? '')
  if (parsed) {
    return {
      schedule: parsed,
      needsReview: false,
      source: 'parsed',
    }
  }

  return {
    schedule: null,
    needsReview: true,
    source: 'unparseable',
  }
}

/**
 * Real lab duration in weeks derived from totalSessions and sessions per week.
 */
export function getLabDurationWeeks(
  totalSessions: number,
  sessionsPerWeek: number
): number {
  const safeSessions = Math.max(1, totalSessions || 16)
  const safePerWeek = Math.max(1, sessionsPerWeek || 2)
  return Math.ceil(safeSessions / safePerWeek)
}

/**
 * Format a Date as YYYY-MM-DD in Asia/Colombo timezone.
 */
export function toColomboDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LAB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/**
 * Convert a YYYY-MM-DD + HH:mm in Asia/Colombo (+05:30) into a UTC Date.
 * Asia/Colombo has no DST and is permanently UTC+05:30.
 */
export function colomboDateTimeToUtc(dateYmd: string, hhmm: string): Date {
  return new Date(`${dateYmd}T${hhmm}:00+05:30`)
}

/**
 * Get the weekday (0=Sun..6=Sat) of a YYYY-MM-DD date in Asia/Colombo.
 */
export function colomboWeekday(dateYmd: string): Weekday {
  const d = new Date(`${dateYmd}T12:00:00+05:30`)
  return d.getUTCDay() as Weekday
}

function addDaysYmd(dateYmd: string, days: number): string {
  const d = new Date(`${dateYmd}T12:00:00+05:30`)
  d.setUTCDate(d.getUTCDate() + days)
  return toColomboDateString(d)
}

export interface ComputedLabSession {
  sessionNumber: number
  weekNumber: number
  dateYmd: string // YYYY-MM-DD in Asia/Colombo
  startAt: Date
  endAt: Date
}

/**
 * Computes exact session dates & Asia/Colombo start/end timestamps for a lab.
 * Returns null if the lab's schedule cannot be resolved.
 */
export function computeLabSessionDates(
  startDate: Date,
  totalSessions: number,
  schedule: StructuredSchedule
): ComputedLabSession[] {
  const daySet = new Set(schedule.daysOfWeek)
  if (daySet.size === 0 || totalSessions <= 0) return []

  const sessions: ComputedLabSession[] = []
  const startYmd = toColomboDateString(startDate)
  let cursorYmd = startYmd
  const maxScanDays = totalSessions * 14

  for (let i = 0; i < maxScanDays && sessions.length < totalSessions; i++) {
    const wd = colomboWeekday(cursorYmd)
    if (daySet.has(wd)) {
      const sessionNumber = sessions.length + 1
      const weekNumber = Math.ceil(sessionNumber / daySet.size)
      sessions.push({
        sessionNumber,
        weekNumber,
        dateYmd: cursorYmd,
        startAt: colomboDateTimeToUtc(cursorYmd, schedule.startTime),
        endAt: colomboDateTimeToUtc(cursorYmd, schedule.endTime),
      })
    }
    cursorYmd = addDaysYmd(cursorYmd, 1)
  }

  return sessions
}

/**
 * Checks whether two structured schedules overlap on at least one shared weekday
 * with overlapping time intervals.
 */
export function doSchedulesOverlap(
  a: StructuredSchedule,
  b: StructuredSchedule
): boolean {
  const sharedDay = a.daysOfWeek.some((d) => b.daysOfWeek.includes(d))
  if (!sharedDay) return false

  const aStart = timeToMinutes(a.startTime)
  const aEnd = timeToMinutes(a.endTime)
  const bStart = timeToMinutes(b.startTime)
  const bEnd = timeToMinutes(b.endTime)

  return aStart < bEnd && bStart < aEnd
}

export interface ConflictCandidateLab {
  id?: string
  name: string
  mentorId?: string
  startDate: Date
  schedule: StructuredSchedule
}

/**
 * Checks whether assigning `mentorId` to `candidate` conflicts with any existing
 * lab assigned to the same mentor.
 * Conflict rule: same mentor cannot have overlapping schedules if their start dates
 * are less than `MENTOR_LAB_MIN_START_GAP_WEEKS` (9 weeks) apart.
 */
export function findMentorScheduleConflict(
  mentorId: string,
  candidate: Omit<ConflictCandidateLab, 'mentorId'>,
  existingLabs: (Pick<Lab, 'id' | 'name' | 'mentorId' | 'schedule' | 'scheduleDays' | 'scheduleStartTime' | 'scheduleEndTime' | 'status'> & {
    startDate: { toDate: () => Date }
  })[]
): { conflictingLabId: string; conflictingLabName: string } | null {
  const minGapMs = MENTOR_LAB_MIN_START_GAP_WEEKS * 7 * 24 * 60 * 60 * 1000
  const candidateStartYmd = toColomboDateString(candidate.startDate)
  const candidateStartMs = new Date(`${candidateStartYmd}T00:00:00+05:30`).getTime()

  for (const existing of existingLabs) {
    if (candidate.id && existing.id === candidate.id) continue
    if (existing.mentorId !== mentorId) continue
    if (existing.status === 'completed') continue

    const resolved = resolveLabSchedule(existing)
    if (!resolved.schedule) continue
    if (!doSchedulesOverlap(candidate.schedule, resolved.schedule)) continue

    const existingStartYmd = toColomboDateString(existing.startDate.toDate())
    const existingStartMs = new Date(`${existingStartYmd}T00:00:00+05:30`).getTime()
    const diffMs = Math.abs(candidateStartMs - existingStartMs)

    if (diffMs < minGapMs) {
      return {
        conflictingLabId: existing.id,
        conflictingLabName: existing.name,
      }
    }
  }

  return null
}
