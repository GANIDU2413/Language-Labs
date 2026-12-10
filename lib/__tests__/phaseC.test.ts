import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  CHECK_IN_EARLY_WINDOW_MINUTES,
  evaluateCheckInWindow,
  computeCheckInStatus,
  canMentorCheckOut,
  resolveMentorSessionStatus,
  getCurrentWeekBoundsColombo,
  isValidZoomUrl,
} = require('../sessions.ts') as typeof import('../sessions')

describe('Phase C: Check-in window & timing', () => {
  const startAt = new Date('2026-07-07T18:00:00+05:30')
  const endAt = new Date('2026-07-07T19:30:00+05:30')

  it('uses a 30-minute early check-in constant', () => {
    assert.equal(CHECK_IN_EARLY_WINDOW_MINUTES, 30)
  })

  it('blocks check-in before the 30-minute early window opens', () => {
    const now = new Date('2026-07-07T17:29:59+05:30')
    const res = evaluateCheckInWindow(startAt, endAt, now)
    assert.equal(res.canCheckIn, false)
    assert.equal(res.reason, 'too_early')
    assert.equal(res.opensAt.toISOString(), new Date('2026-07-07T17:30:00+05:30').toISOString())
  })

  it('allows check-in right at the 30-minute early boundary and up to session end', () => {
    assert.equal(
      evaluateCheckInWindow(startAt, endAt, new Date('2026-07-07T17:30:00+05:30')).canCheckIn,
      true
    )
    assert.equal(
      evaluateCheckInWindow(startAt, endAt, new Date('2026-07-07T18:15:00+05:30')).canCheckIn,
      true
    )
    assert.equal(evaluateCheckInWindow(startAt, endAt, endAt).canCheckIn, true)
  })

  it('closes check-in once the session has ended', () => {
    const res = evaluateCheckInWindow(
      startAt,
      endAt,
      new Date('2026-07-07T19:30:01+05:30')
    )
    assert.equal(res.canCheckIn, false)
    assert.equal(res.reason, 'ended')
  })
})

describe('Phase C: Check-in status & late minutes', () => {
  const startAt = new Date('2026-07-07T18:00:00+05:30')

  it('marks on_time when checked in before or exactly at start', () => {
    assert.deepEqual(
      computeCheckInStatus(startAt, new Date('2026-07-07T17:45:00+05:30')),
      { status: 'on_time', lateMinutes: 0 }
    )
    assert.deepEqual(computeCheckInStatus(startAt, startAt), {
      status: 'on_time',
      lateMinutes: 0,
    })
  })

  it('marks late with ceiling minutes when checked in after start', () => {
    assert.deepEqual(
      computeCheckInStatus(startAt, new Date('2026-07-07T18:00:05+05:30')),
      { status: 'late', lateMinutes: 1 }
    )
    assert.deepEqual(
      computeCheckInStatus(startAt, new Date('2026-07-07T18:12:30+05:30')),
      { status: 'late', lateMinutes: 13 }
    )
  })
})

describe('Phase C: Optional check-out & effective session status', () => {
  const startAt = new Date('2026-07-07T18:00:00+05:30')
  const endAt = new Date('2026-07-07T19:30:00+05:30')

  it('allows check-out only on the session date after session end when checked in and not yet checked out', () => {
    assert.equal(
      canMentorCheckOut({
        sessionDateYmd: '2026-07-07',
        sessionEndAt: endAt,
        now: new Date('2026-07-07T19:35:00+05:30'),
        hasCheckedIn: true,
        hasCheckedOut: false,
      }),
      true
    )
    // Before session end
    assert.equal(
      canMentorCheckOut({
        sessionDateYmd: '2026-07-07',
        sessionEndAt: endAt,
        now: new Date('2026-07-07T19:15:00+05:30'),
        hasCheckedIn: true,
        hasCheckedOut: false,
      }),
      false
    )
    // Already checked out
    assert.equal(
      canMentorCheckOut({
        sessionDateYmd: '2026-07-07',
        sessionEndAt: endAt,
        now: new Date('2026-07-07T19:35:00+05:30'),
        hasCheckedIn: true,
        hasCheckedOut: true,
      }),
      false
    )
    // Next day in Asia/Colombo
    assert.equal(
      canMentorCheckOut({
        sessionDateYmd: '2026-07-07',
        sessionEndAt: endAt,
        now: new Date('2026-07-08T00:05:00+05:30'),
        hasCheckedIn: true,
        hasCheckedOut: false,
      }),
      false
    )
  })

  it('resolves not_held, on_leave, absent, open, upcoming, and recorded check-ins accurately', () => {
    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T18:05:00+05:30'),
        overrideResolution: 'not_held',
      }),
      'not_held'
    )

    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T18:05:00+05:30'),
        overrideResolution: 'substituted',
        isSubstituteViewing: false,
      }),
      'on_leave'
    )

    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T18:05:00+05:30'),
        overrideResolution: 'substituted',
        isSubstituteViewing: true,
      }),
      'open'
    )

    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T19:35:00+05:30'),
      }),
      'absent'
    )

    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T19:35:00+05:30'),
        checkInRecord: { status: 'late' },
      }),
      'late'
    )

    assert.equal(
      resolveMentorSessionStatus({
        sessionStartAt: startAt,
        sessionEndAt: endAt,
        now: new Date('2026-07-07T16:00:00+05:30'),
      }),
      'upcoming'
    )
  })
})

describe('Phase C: Week bounds & Zoom URL validation', () => {
  it('computes Monday-to-Sunday bounds in Asia/Colombo', () => {
    // 2026-07-08 is Wednesday; 2026-07-08T01:00+05:30 is still Wednesday in Colombo (Tuesday UTC)
    assert.deepEqual(
      getCurrentWeekBoundsColombo(new Date('2026-07-08T01:00:00+05:30')),
      { weekStartYmd: '2026-07-06', weekEndYmd: '2026-07-12' }
    )
    // Sunday maps back to Monday of same week
    assert.deepEqual(
      getCurrentWeekBoundsColombo(new Date('2026-07-12T22:00:00+05:30')),
      { weekStartYmd: '2026-07-06', weekEndYmd: '2026-07-12' }
    )
  })

  it('validates Zoom URLs properly', () => {
    assert.equal(isValidZoomUrl('https://us02web.zoom.us/j/123456789'), true)
    assert.equal(isValidZoomUrl('http://zoom.us/j/123'), true)
    assert.equal(isValidZoomUrl('javascript:alert(1)'), false)
    assert.equal(isValidZoomUrl('not-a-url'), false)
  })
})
