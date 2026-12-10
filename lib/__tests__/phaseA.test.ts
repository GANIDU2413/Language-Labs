import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  CHECK_IN_EARLY_WINDOW_MINUTES,
  LAB_TIMEZONE,
  MENTOR_LAB_MIN_START_GAP_WEEKS,
  computeLabSessionDates,
  findMentorScheduleConflict,
  formatScheduleDisplay,
  getLabDurationWeeks,
  parseLegacySchedule,
  resolveLabSchedule,
} = require('../schedule.ts') as typeof import('../schedule')

const {
  buildFounderUnifiedMentor,
  buildMentorUnifiedMentor,
} = require('../mentorDirectory.ts') as typeof import('../mentorDirectory')

describe('Schedule constants and formatting (Asia/Colombo)', () => {
  it('defines expected constants', () => {
    assert.equal(LAB_TIMEZONE, 'Asia/Colombo')
    assert.equal(MENTOR_LAB_MIN_START_GAP_WEEKS, 9)
    assert.equal(CHECK_IN_EARLY_WINDOW_MINUTES, 30)
  })

  it('formats structured schedule display string cleanly', () => {
    const display = formatScheduleDisplay({
      daysOfWeek: [4, 2],
      startTime: '18:00',
      endTime: '19:30',
    })
    assert.equal(display, 'Tuesdays and Thursdays, 6:00 PM — 7:30 PM')
  })

  it('computes real lab duration separately from the 9-week conflict constant', () => {
    assert.equal(getLabDurationWeeks(16, 2), 8)
  })
})

describe('Legacy schedule fallback parser & needsReview flagging', () => {
  it('parses unambiguous legacy schedule strings', () => {
    const parsed = parseLegacySchedule('Tuesdays and Thursdays, 6:00 PM — 7:30 PM')
    assert.deepEqual(parsed, {
      daysOfWeek: [2, 4],
      startTime: '18:00',
      endTime: '19:30',
    })

    const parsed24 = parseLegacySchedule('Mon & Wed, 18:00 - 19:30')
    assert.deepEqual(parsed24, {
      daysOfWeek: [1, 3],
      startTime: '18:00',
      endTime: '19:30',
    })
  })

  it('returns null and flags needsReview when schedule is ambiguous or unparseable (never guesses)', () => {
    assert.equal(parseLegacySchedule('Tuesdays and Thursdays, 6:00 - 7:30 PM'), null)
    assert.equal(parseLegacySchedule('Weekends only'), null)
    assert.equal(parseLegacySchedule('Mondays at 6:00 PM'), null)

    const resolved = resolveLabSchedule({ schedule: 'Weekends flexible' })
    assert.equal(resolved.schedule, null)
    assert.equal(resolved.needsReview, true)
    assert.equal(resolved.source, 'unparseable')
  })

  it('prefers explicit structured fields over legacy text', () => {
    const resolved = resolveLabSchedule({
      schedule: 'unparseable text',
      scheduleDays: [1, 3],
      scheduleStartTime: '09:00',
      scheduleEndTime: '10:30',
    })
    assert.equal(resolved.needsReview, false)
    assert.equal(resolved.source, 'structured')
    assert.deepEqual(resolved.schedule, {
      daysOfWeek: [1, 3],
      startTime: '09:00',
      endTime: '10:30',
    })
  })
})

describe('Session dates & mentor conflict detection', () => {
  it('computes 16 session dates with Asia/Colombo (+05:30) timestamps', () => {
    // 2026-12-08 is a Tuesday
    const sessions = computeLabSessionDates(
      new Date('2026-12-08T00:00:00+05:30'),
      16,
      { daysOfWeek: [2, 4], startTime: '18:00', endTime: '19:30' }
    )
    assert.equal(sessions.length, 16)
    assert.equal(sessions[0].dateYmd, '2026-12-08')
    assert.equal(sessions[1].dateYmd, '2026-12-10')
    assert.equal(sessions[0].startAt.toISOString(), '2026-12-08T12:30:00.000Z')
    assert.equal(sessions[0].endAt.toISOString(), '2026-12-08T14:00:00.000Z')
  })

  it('rejects overlapping schedule for same mentor when start dates are < 9 weeks apart', () => {
    const existing = [
      {
        id: 'lab-1',
        name: 'Evening Batch 1',
        mentorId: 'mentor-1',
        status: 'ongoing' as const,
        schedule: 'Tuesdays and Thursdays, 6:00 PM — 7:30 PM',
        scheduleDays: [2, 4] as (0 | 1 | 2 | 3 | 4 | 5 | 6)[],
        scheduleStartTime: '18:00',
        scheduleEndTime: '19:30',
        startDate: { toDate: () => new Date('2026-12-01T12:00:00+05:30') },
      },
    ]

    // 8 weeks (56 days) later, overlapping Thursday 19:00-20:00 -> conflict
    const conflict = findMentorScheduleConflict(
      'mentor-1',
      {
        name: 'Evening Batch 2',
        startDate: new Date('2027-01-26T12:00:00+05:30'),
        schedule: {
          daysOfWeek: [4],
          startTime: '19:00',
          endTime: '20:00',
        },
      },
      existing
    )
    assert.deepEqual(conflict, {
      conflictingLabId: 'lab-1',
      conflictingLabName: 'Evening Batch 1',
    })

    // Exactly 9 weeks (63 days) later -> allowed
    const allowedAt9Weeks = findMentorScheduleConflict(
      'mentor-1',
      {
        name: 'Evening Batch 3',
        startDate: new Date('2027-02-02T12:00:00+05:30'),
        schedule: {
          daysOfWeek: [2, 4],
          startTime: '18:00',
          endTime: '19:30',
        },
      },
      existing
    )
    assert.equal(allowedAt9Weeks, null)

    // Non-overlapping time on same weekday within 9 weeks -> allowed
    const nonOverlappingTime = findMentorScheduleConflict(
      'mentor-1',
      {
        name: 'Night Batch',
        startDate: new Date('2026-12-08T12:00:00+05:30'),
        schedule: {
          daysOfWeek: [2, 4],
          startTime: '19:30',
          endTime: '21:00',
        },
      },
      existing
    )
    assert.equal(nonOverlappingTime, null)
  })
})

describe('Unified Mentor Directory builders', () => {
  it('builds Founder unified entry from admins/profile and admin user', () => {
    const founder = buildFounderUnifiedMentor({
      adminUser: {
        uid: 'admin-1',
        email: 'founder@languagelabs.lk',
        phone: '0770000000',
        firstName: 'Admin',
        lastName: 'User',
        fullName: 'Admin User',
        disabled: false,
      },
      founderProfile: {
        firstName: 'Amaya',
        lastName: 'Silva',
        photoUrl: 'https://example.com/founder.jpg',
        whatsappNumber: '0771112222',
        experience: '12 years IELTS & Spoken English',
        introduction: 'Hi',
        qualifications: ['TESOL'],
        teachingStyle: 'Interactive',
        whyCreated: 'Passion',
      },
    })

    assert.equal(founder.uid, 'admin-1')
    assert.equal(founder.role, 'admin')
    assert.equal(founder.isFounder, true)
    assert.equal(founder.name, 'Amaya Silva')
    assert.equal(founder.whatsappNumber, '0771112222')
    assert.equal(founder.experience, '12 years IELTS & Spoken English')
    assert.equal(founder.active, true)
  })

  it('builds Mentor unified entry and respects disabled user status', () => {
    const activeMentor = buildMentorUnifiedMentor(
      {
        uid: 'm-1',
        firstName: 'Kasun',
        lastName: 'Perera',
        fullName: 'Kasun Perera',
        email: 'kasun@languagelabs.lk',
        phone: '0773334444',
        experience: '5 years',
        active: true,
      },
      { disabled: false }
    )
    assert.equal(activeMentor.active, true)
    assert.equal(activeMentor.isFounder, false)

    const deactivatedMentor = buildMentorUnifiedMentor(
      {
        uid: 'm-1',
        firstName: 'Kasun',
        lastName: 'Perera',
        fullName: 'Kasun Perera',
        email: 'kasun@languagelabs.lk',
        phone: '0773334444',
        experience: '5 years',
        active: true,
      },
      { disabled: true }
    )
    assert.equal(deactivatedMentor.active, false)
  })
})
