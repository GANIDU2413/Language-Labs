import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  FEEDBACK_MIN_COUNT_FOR_AVERAGE,
  FEEDBACK_MAX_COMMENT_LENGTH,
  FEEDBACK_RATE_LIMIT_WINDOW_MS,
  FEEDBACK_RATE_LIMIT_MAX_PER_WINDOW,
  makeFeedbackDocId,
  validateFeedbackInput,
  canStudentSubmitFeedback,
  roundFeedbackDateToWeekLabel,
  evaluateFeedbackRateLimit,
  buildAnonymousMentorFeedbackView,
  computeFounderMentorAverages,
} = require('../feedback.ts') as typeof import('../feedback')

describe('Phase F: Composite key (mid-course mentor change) & eligibility', () => {
  it('keys feedback by labId + studentId + mentorId so mentor changes keep separate submissions', () => {
    const keyA = makeFeedbackDocId('lab-1', 'stu-1', 'mentor-A')
    const keyB = makeFeedbackDocId('lab-1', 'stu-1', 'mentor-B')
    assert.equal(keyA, 'lab-1_stu-1_mentor-A')
    assert.equal(keyB, 'lab-1_stu-1_mentor-B')
    assert.notEqual(keyA, keyB)
  })

  it('blocks feedback when student has no lab, lab has no mentor, or lab is completed', () => {
    assert.equal(
      canStudentSubmitFeedback({
        enrolledLabId: null,
        labStatus: 'ongoing',
        labMentorId: 'm1',
      }).allowed,
      false
    )
    assert.equal(
      canStudentSubmitFeedback({
        enrolledLabId: 'lab-1',
        labStatus: 'ongoing',
        labMentorId: null,
      }).allowed,
      false
    )
    assert.equal(
      canStudentSubmitFeedback({
        enrolledLabId: 'lab-1',
        labStatus: 'completed',
        labMentorId: 'm1',
      }).allowed,
      false
    )
    assert.deepEqual(
      canStudentSubmitFeedback({
        enrolledLabId: 'lab-1',
        labStatus: 'ongoing',
        labMentorId: 'm1',
      }),
      { allowed: true }
    )
  })
})

describe('Phase F: Input validation, 1000-char limit & rate limiting', () => {
  it('validates 1-5 integer ratings, trims comments, keeps plain text, and caps at 1000 chars', () => {
    assert.equal(validateFeedbackInput(0, 'Great').valid, false)
    assert.equal(validateFeedbackInput(6, 'Great').valid, false)
    assert.equal(validateFeedbackInput(3.5, 'Great').valid, false)
    assert.equal(validateFeedbackInput(5, '   \n\t  ').valid, false)

    const tooLong = 'a'.repeat(FEEDBACK_MAX_COMMENT_LENGTH + 1)
    assert.equal(validateFeedbackInput(5, tooLong).valid, false)

    const exact = 'a'.repeat(FEEDBACK_MAX_COMMENT_LENGTH)
    assert.deepEqual(validateFeedbackInput(4, `  ${exact}  `), {
      valid: true,
      rating: 4,
      comment: exact,
    })

    // HTML-like characters remain plain text without stripping or executing
    assert.deepEqual(
      validateFeedbackInput(5, '  Loved <b>session</b> & feedback!  '),
      {
        valid: true,
        rating: 5,
        comment: 'Loved <b>session</b> & feedback!',
      }
    )
  })

  it('enforces per-student submission rate limit across a sliding window', () => {
    const t0 = 1_700_000_000_000
    let timestamps: number[] = []

    for (let i = 0; i < FEEDBACK_RATE_LIMIT_MAX_PER_WINDOW; i++) {
      const res = evaluateFeedbackRateLimit(timestamps, t0 + i * 1000)
      assert.equal(res.allowed, true)
      if (res.allowed) timestamps = res.updatedTimestamps
    }

    // 6th call within 60s must be blocked
    const blocked = evaluateFeedbackRateLimit(timestamps, t0 + 10_000)
    assert.equal(blocked.allowed, false)
    if (!blocked.allowed) {
      assert.ok(blocked.retryAfterSeconds >= 1)
    }

    // Once oldest timestamps age out of window, submissions resume
    const resumed = evaluateFeedbackRateLimit(
      timestamps,
      t0 + FEEDBACK_RATE_LIMIT_WINDOW_MS + 1000
    )
    assert.equal(resumed.allowed, true)
  })
})

describe('Phase F: Mentor anonymity, week rounding & min-3 average threshold', () => {
  it('uses min count 3 constant and rounds timestamps to Asia/Colombo Monday', () => {
    assert.equal(FEEDBACK_MIN_COUNT_FOR_AVERAGE, 3)
    // Sunday 2026-12-13 evening in Colombo belongs to Week of 2026-12-07
    assert.equal(
      roundFeedbackDateToWeekLabel(new Date('2026-12-13T21:00:00+05:30')),
      'Week of 2026-12-07'
    )
    // Wednesday 2026-12-09 early AM Colombo (Tuesday late UTC) belongs to Week of 2026-12-07
    assert.equal(
      roundFeedbackDateToWeekLabel(new Date('2026-12-09T02:00:00+05:30')),
      'Week of 2026-12-07'
    )
  })

  it('hides averages when < 3 visible entries exist, strips student fields, and excludes hidden rows', () => {
    const entries = [
      // Lab A: 2 visible + 1 hidden -> visible count is 2 (< 3), so lab average MUST be hidden!
      {
        id: 'labA_s1_m1',
        labId: 'labA',
        labName: 'Lab A',
        mentorId: 'm1',
        studentId: 's1',
        studentName: 'Alice',
        rating: 5,
        comment: 'Great pacing!',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-09T10:00:00+05:30').getTime(),
      },
      {
        id: 'labA_s2_m1',
        labId: 'labA',
        labName: 'Lab A',
        mentorId: 'm1',
        studentId: 's2',
        studentName: 'Bob',
        rating: 4,
        comment: 'Helpful feedback',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-10T10:00:00+05:30').getTime(),
      },
      {
        id: 'labA_s3_m1',
        labId: 'labA',
        labName: 'Lab A',
        mentorId: 'm1',
        studentId: 's3',
        studentName: 'Mallory',
        rating: 1,
        comment: 'Spam hidden comment',
        hiddenByAdmin: true,
        timestampMillis: new Date('2026-12-11T10:00:00+05:30').getTime(),
      },
      // Lab B: 3 visible -> visible count is 3 (>= 3), so Lab B average MUST be shown (4.3)
      {
        id: 'labB_s4_m1',
        labId: 'labB',
        labName: 'Lab B',
        mentorId: 'm1',
        rating: 5,
        comment: 'Clear explanations',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-12T10:00:00+05:30').getTime(),
      },
      {
        id: 'labB_s5_m1',
        labId: 'labB',
        labName: 'Lab B',
        mentorId: 'm1',
        rating: 4,
        comment: 'Very patient',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-12T11:00:00+05:30').getTime(),
      },
      {
        id: 'labB_s6_m1',
        labId: 'labB',
        labName: 'Lab B',
        mentorId: 'm1',
        rating: 4,
        comment: 'Good exercises',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-12T12:00:00+05:30').getTime(),
      },
      // Another mentor's review must be ignored
      {
        id: 'labC_s7_m2',
        labId: 'labC',
        labName: 'Lab C',
        mentorId: 'm2',
        rating: 2,
        comment: 'Other mentor review',
        hiddenByAdmin: false,
        timestampMillis: new Date('2026-12-12T12:00:00+05:30').getTime(),
      },
    ]

    const view = buildAnonymousMentorFeedbackView(entries, 'm1')
    assert.equal(view.totalVisibleCount, 5)
    assert.equal(view.overallAverageHidden, false)
    assert.equal(view.overallAverageRating, 4.4) // (5+4+5+4+4)/5

    // Verify no student identity or exact timestamp leaked in items
    for (const item of view.items) {
      assert.equal('studentId' in item, false)
      assert.equal('studentName' in item, false)
      assert.equal('timestampMillis' in item, false)
      assert.equal(item.weekLabel, 'Week of 2026-12-07')
    }
    assert.equal(
      view.items.some((i) => i.id === 'labA_s3_m1'),
      false
    )

    const labA = view.labs.find((l) => l.labId === 'labA')!
    assert.equal(labA.count, 2)
    assert.equal(labA.averageHidden, true)
    assert.equal(labA.averageRating, null)

    const labB = view.labs.find((l) => l.labId === 'labB')!
    assert.equal(labB.count, 3)
    assert.equal(labB.averageHidden, false)
    assert.equal(labB.averageRating, 4.3)
  })
})

describe('Phase F: Founder average rating calculation excluding hidden entries', () => {
  it('computes mentor averages excluding hiddenByAdmin entries', () => {
    const averages = computeFounderMentorAverages([
      { mentorId: 'm1', rating: 5, hiddenByAdmin: false },
      { mentorId: 'm1', rating: 3, hiddenByAdmin: false },
      { mentorId: 'm1', rating: 1, hiddenByAdmin: true },
      { mentorId: 'm2', rating: 1, hiddenByAdmin: true },
    ])

    const m1 = averages.find((a) => a.mentorId === 'm1')!
    assert.deepEqual(m1, {
      mentorId: 'm1',
      visibleCount: 2,
      hiddenCount: 1,
      averageRating: 4,
    })

    const m2 = averages.find((a) => a.mentorId === 'm2')!
    assert.deepEqual(m2, {
      mentorId: 'm2',
      visibleCount: 0,
      hiddenCount: 1,
      averageRating: null,
    })
  })
})
