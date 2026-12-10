import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  MEET_MENTOR_COOLDOWN_MS,
  buildMeetMentorEmailBody,
  computeMeetMentorCooldown,
} = require('../meetMentor.ts') as typeof import('../meetMentor')

const {
  findMentorScheduleConflict,
} = require('../schedule.ts') as typeof import('../schedule')

describe('Meet Your Mentor 24-hour rate limiting', () => {
  it('allows contact when never sent before', () => {
    assert.deepEqual(computeMeetMentorCooldown(null, 1_000_000), {
      canContact: true,
      nextAllowedAtMillis: null,
    })
  })

  it('blocks contact within 24 hours and allows once 24 hours pass', () => {
    const sentAt = 1_700_000_000_000
    const blocked = computeMeetMentorCooldown(
      sentAt,
      sentAt + MEET_MENTOR_COOLDOWN_MS - 1000
    )
    assert.equal(blocked.canContact, false)
    assert.equal(blocked.nextAllowedAtMillis, sentAt + MEET_MENTOR_COOLDOWN_MS)

    const allowed = computeMeetMentorCooldown(
      sentAt,
      sentAt + MEET_MENTOR_COOLDOWN_MS
    )
    assert.deepEqual(allowed, {
      canContact: true,
      nextAllowedAtMillis: null,
    })
  })

  it('builds branded email with full student details, wa.me link, and HTML escaping', () => {
    const html = buildMeetMentorEmailBody({
      mentorFirstName: 'Kasun',
      studentName: 'Amaya <Perera>',
      studentEmail: 'amaya@example.com',
      studentPhone: '0771234567',
      labName: 'Batch 1',
      labTypeName: 'Spoken English',
      schedule: 'Tuesdays and Thursdays, 6:00 PM — 7:30 PM',
    })

    assert.match(html, /Amaya &lt;Perera&gt;/)
    assert.match(html, /amaya@example\.com/)
    assert.match(html, /0771234567/)
    assert.match(html, /Batch 1/)
    assert.match(html, /Spoken English/)
    assert.match(html, /Tuesdays and Thursdays, 6:00 PM — 7:30 PM/)
    assert.match(html, /https:\/\/wa\.me\/0771234567/)
  })

  it('omits wa.me button when student phone is missing', () => {
    const html = buildMeetMentorEmailBody({
      mentorFirstName: 'Kasun',
      studentName: 'Nimal',
      studentEmail: 'nimal@example.com',
      studentPhone: '',
      labName: 'Batch 2',
      labTypeName: null,
      schedule: 'Mondays, 6:00 PM — 7:30 PM',
    })

    assert.doesNotMatch(html, /wa\.me/)
    assert.match(html, /Not provided/)
    assert.match(html, /Not assigned/)
  })
})

describe('Mentor conflict edge cases (Phase B)', () => {
  const baseLab = {
    id: 'lab-1',
    name: 'Existing Lab',
    mentorId: 'mentor-1',
    status: 'ongoing' as const,
    schedule: 'Tuesdays and Thursdays, 6:00 PM — 7:30 PM',
    scheduleDays: [2, 4] as (0 | 1 | 2 | 3 | 4 | 5 | 6)[],
    scheduleStartTime: '18:00',
    scheduleEndTime: '19:30',
    startDate: { toDate: () => new Date('2026-12-01T12:00:00+05:30') },
  }

  it('skips self when editing the same lab and skips completed labs', () => {
    assert.equal(
      findMentorScheduleConflict(
        'mentor-1',
        {
          id: 'lab-1',
          name: 'Existing Lab',
          startDate: new Date('2026-12-01T12:00:00+05:30'),
          schedule: { daysOfWeek: [2, 4], startTime: '18:00', endTime: '19:30' },
        },
        [baseLab]
      ),
      null
    )

    assert.equal(
      findMentorScheduleConflict(
        'mentor-1',
        {
          name: 'New Lab',
          startDate: new Date('2026-12-08T12:00:00+05:30'),
          schedule: { daysOfWeek: [2, 4], startTime: '18:00', endTime: '19:30' },
        },
        [{ ...baseLab, status: 'completed' as const }]
      ),
      null
    )
  })

  it('allows assigning a different mentor to the exact same schedule', () => {
    assert.equal(
      findMentorScheduleConflict(
        'mentor-2',
        {
          name: 'Parallel Batch',
          startDate: new Date('2026-12-01T12:00:00+05:30'),
          schedule: { daysOfWeek: [2, 4], startTime: '18:00', endTime: '19:30' },
        },
        [baseLab]
      ),
      null
    )
  })
})
