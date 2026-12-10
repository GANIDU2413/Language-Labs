import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  validateLeaveDateRange,
  doTimeIntervalsOverlap,
  hasApprovedLeaveOnDate,
  isSubstituteAvailableForSession,
  computeMonthlyMentorTotals,
} = require('../leave.ts') as typeof import('../leave')

describe('Phase E: Leave date range validation & interval overlap', () => {
  it('validates single-day and multi-day ranges and rejects bad/excessive ranges', () => {
    assert.deepEqual(validateLeaveDateRange('2026-08-05', '2026-08-05'), {
      valid: true,
      daysCount: 1,
    })
    assert.deepEqual(validateLeaveDateRange('2026-08-05', '2026-08-07'), {
      valid: true,
      daysCount: 3,
    })
    assert.equal(validateLeaveDateRange('2026-08-07', '2026-08-05').valid, false)
    assert.equal(validateLeaveDateRange('2026-02-30', '2026-03-01').valid, false)
    assert.equal(validateLeaveDateRange('2026-01-01', '2026-04-01').valid, false)
  })

  it('detects overlapping intervals while allowing back-to-back sessions', () => {
    const startA = new Date('2026-08-05T18:00:00+05:30').getTime()
    const endA = new Date('2026-08-05T19:30:00+05:30').getTime()
    const backToBackStart = new Date('2026-08-05T19:30:00+05:30').getTime()
    const backToBackEnd = new Date('2026-08-05T21:00:00+05:30').getTime()
    const overlappingStart = new Date('2026-08-05T19:00:00+05:30').getTime()
    const overlappingEnd = new Date('2026-08-05T20:30:00+05:30').getTime()

    assert.equal(
      doTimeIntervalsOverlap(startA, endA, backToBackStart, backToBackEnd),
      false
    )
    assert.equal(
      doTimeIntervalsOverlap(startA, endA, overlappingStart, overlappingEnd),
      true
    )
  })
})

describe('Phase E: Substitute mentor availability', () => {
  const targetSession = {
    labId: 'lab-1',
    labName: 'Spoken Batch A',
    dateYmd: '2026-08-05',
    startAtMs: new Date('2026-08-05T18:00:00+05:30').getTime(),
    endAtMs: new Date('2026-08-05T19:30:00+05:30').getTime(),
  }

  const approvedLeaves = [
    {
      mentorId: 'mentor-on-leave',
      status: 'approved' as const,
      startDate: '2026-08-04',
      endDate: '2026-08-06',
    },
    {
      mentorId: 'mentor-pending-leave',
      status: 'pending' as const,
      startDate: '2026-08-05',
      endDate: '2026-08-05',
    },
  ]

  it('checks approved leaves only on target date', () => {
    assert.equal(
      hasApprovedLeaveOnDate(approvedLeaves, 'mentor-on-leave', '2026-08-05'),
      true
    )
    assert.equal(
      hasApprovedLeaveOnDate(approvedLeaves, 'mentor-pending-leave', '2026-08-05'),
      false
    )
  })

  it('rejects inactive mentors, self, mentors on leave, and overlapping sessions', () => {
    assert.equal(
      isSubstituteAvailableForSession({
        candidateMentorId: 'm2',
        originalMentorId: 'm1',
        candidateActive: false,
        targetSession,
        candidateScheduledSessions: [],
        approvedLeaves,
      }).available,
      false
    )

    assert.equal(
      isSubstituteAvailableForSession({
        candidateMentorId: 'm1',
        originalMentorId: 'm1',
        candidateActive: true,
        targetSession,
        candidateScheduledSessions: [],
        approvedLeaves,
      }).available,
      false
    )

    assert.equal(
      isSubstituteAvailableForSession({
        candidateMentorId: 'mentor-on-leave',
        originalMentorId: 'm1',
        candidateActive: true,
        targetSession,
        candidateScheduledSessions: [],
        approvedLeaves,
      }).available,
      false
    )

    assert.equal(
      isSubstituteAvailableForSession({
        candidateMentorId: 'm2',
        originalMentorId: 'm1',
        candidateActive: true,
        targetSession,
        candidateScheduledSessions: [
          {
            labId: 'lab-other',
            labName: 'IELTS Evening',
            dateYmd: '2026-08-05',
            startAtMs: new Date('2026-08-05T18:30:00+05:30').getTime(),
            endAtMs: new Date('2026-08-05T20:00:00+05:30').getTime(),
          },
        ],
        approvedLeaves,
      }).available,
      false
    )
  })

  it('accepts free candidate even when teaching a non-overlapping session on same day', () => {
    assert.deepEqual(
      isSubstituteAvailableForSession({
        candidateMentorId: 'm2',
        originalMentorId: 'm1',
        candidateActive: true,
        targetSession,
        candidateScheduledSessions: [
          {
            labId: 'lab-morning',
            labName: 'Morning Lab',
            dateYmd: '2026-08-05',
            startAtMs: new Date('2026-08-05T09:00:00+05:30').getTime(),
            endAtMs: new Date('2026-08-05T10:30:00+05:30').getTime(),
          },
        ],
        approvedLeaves,
      }),
      { available: true }
    )
  })
})

describe('Phase E: Monthly mentor attendance totals', () => {
  it('computes accurate monthly status breakdowns per mentor', () => {
    const totals = computeMonthlyMentorTotals([
      {
        mentorId: 'm1',
        mentorName: 'Asha',
        sessionDate: '2026-08-02',
        effectiveStatus: 'on_time',
        lateMinutes: 0,
      },
      {
        mentorId: 'm1',
        mentorName: 'Asha',
        sessionDate: '2026-08-05',
        effectiveStatus: 'late',
        lateMinutes: 7,
      },
      {
        mentorId: 'm1',
        mentorName: 'Asha',
        sessionDate: '2026-08-09',
        effectiveStatus: 'absent',
        lateMinutes: 0,
      },
      {
        mentorId: 'm1',
        mentorName: 'Asha',
        sessionDate: '2026-08-12',
        effectiveStatus: 'on_leave',
        lateMinutes: 0,
      },
      {
        mentorId: 'm1',
        mentorName: 'Asha',
        sessionDate: '2026-08-16',
        effectiveStatus: 'not_held',
        lateMinutes: 0,
      },
      {
        mentorId: 'm2',
        mentorName: 'Founder',
        sessionDate: '2026-08-12',
        effectiveStatus: 'substituted',
        lateMinutes: 3,
      },
    ])

    assert.equal(totals.length, 2)
    assert.deepEqual(totals[0], {
      mentorId: 'm1',
      mentorName: 'Asha',
      monthYmd: '2026-08',
      totalSessions: 5,
      onTime: 1,
      late: 1,
      absent: 1,
      onLeave: 1,
      substituted: 0,
      notHeld: 1,
      totalLateMinutes: 7,
    })
    assert.deepEqual(totals[1], {
      mentorId: 'm2',
      mentorName: 'Founder',
      monthYmd: '2026-08',
      totalSessions: 1,
      onTime: 0,
      late: 0,
      absent: 0,
      onLeave: 0,
      substituted: 1,
      notHeld: 0,
      totalLateMinutes: 3,
    })
  })
})
