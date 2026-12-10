import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import {
  requireEnrolledStudent,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import {
  canStudentSubmitFeedback,
  evaluateFeedbackRateLimit,
  FEEDBACK_MAX_COMMENT_LENGTH,
  makeFeedbackDocId,
  validateFeedbackInput,
} from '@/lib/feedback'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import type { Lab, MentorFeedback } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireEnrolledStudent(request)
    if (!user.enrolledLabId) {
      return NextResponse.json({
        hasLab: false,
        lab: null,
        currentMentor: null,
        canSubmit: false,
        blockedReason: 'You are not enrolled in a lab yet.',
        currentSubmission: null,
        previousSubmissions: [],
        maxCommentLength: FEEDBACK_MAX_COMMENT_LENGTH,
      })
    }

    const [labSnap, feedbackSnap] = await Promise.all([
      db.collection('labs').doc(user.enrolledLabId).get(),
      db
        .collection('mentorFeedback')
        .where('studentId', '==', uid)
        .get(),
    ])

    if (!labSnap.exists) {
      return NextResponse.json({
        hasLab: false,
        lab: null,
        currentMentor: null,
        canSubmit: false,
        blockedReason: 'Enrolled lab not found.',
        currentSubmission: null,
        previousSubmissions: [],
        maxCommentLength: FEEDBACK_MAX_COMMENT_LENGTH,
      })
    }

    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab
    const currentMentor = lab.mentorId
      ? await getUnifiedMentorById(db, lab.mentorId)
      : null

    const eligibility = canStudentSubmitFeedback({
      enrolledLabId: lab.id,
      labStatus: lab.status,
      labMentorId: lab.mentorId ?? null,
    })

    const labSubmissions = feedbackSnap.docs
      .map(
        (d) =>
          ({
            id: d.id,
            ...(d.data() as Omit<MentorFeedback, 'id'>),
          }) as MentorFeedback
      )
      .filter((f) => f.labId === lab.id)
      .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt))

    const currentSubmissionRaw = lab.mentorId
      ? (labSubmissions.find((s) => s.mentorId === lab.mentorId) ?? null)
      : null

    const previousSubmissions = labSubmissions
      .filter((s) => s.mentorId !== lab.mentorId)
      .map((s) => ({
        id: s.id,
        mentorId: s.mentorId,
        mentorName: s.mentorName,
        rating: s.rating,
        comment: s.comment,
        updatedAtMillis: toMillis(s.updatedAt) || toMillis(s.createdAt),
      }))

    return NextResponse.json({
      hasLab: true,
      lab: {
        id: lab.id,
        name: lab.name,
        status: lab.status,
      },
      currentMentor: currentMentor
        ? {
            uid: currentMentor.uid,
            name: currentMentor.name,
            active: currentMentor.active,
            isFounder: currentMentor.isFounder,
          }
        : null,
      canSubmit: eligibility.allowed,
      blockedReason: eligibility.allowed ? null : eligibility.reason,
      currentSubmission: currentSubmissionRaw
        ? {
            id: currentSubmissionRaw.id,
            mentorId: currentSubmissionRaw.mentorId,
            mentorName: currentSubmissionRaw.mentorName,
            rating: currentSubmissionRaw.rating,
            comment: currentSubmissionRaw.comment,
            updatedAtMillis:
              toMillis(currentSubmissionRaw.updatedAt) ||
              toMillis(currentSubmissionRaw.createdAt),
          }
        : null,
      previousSubmissions,
      maxCommentLength: FEEDBACK_MAX_COMMENT_LENGTH,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

const putSchema = z.object({
  rating: z.number(),
  comment: z.string(),
})

export async function PUT(request: Request) {
  try {
    const { uid, user, db } = await requireEnrolledStudent(request)
    if (!user.enrolledLabId) {
      return NextResponse.json(
        { error: 'You are not enrolled in a lab.' },
        { status: 400 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const parsedBody = putSchema.safeParse(body)
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: 'Please provide a rating (1–5) and a comment.' },
        { status: 400 }
      )
    }

    const validated = validateFeedbackInput(
      parsedBody.data.rating,
      parsedBody.data.comment
    )
    if (!validated.valid) {
      return NextResponse.json({ error: validated.error }, { status: 400 })
    }

    // Check sliding-window rate limit per student atomically
    const rateRef = db.collection('feedbackRateLimits').doc(uid)
    const nowMs = Date.now()
    const rateCheck = await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef)
      const prevTimestamps = snap.exists
        ? ((snap.data()?.submissionTimestamps as number[] | undefined) ?? [])
        : []
      const evalRes = evaluateFeedbackRateLimit(prevTimestamps, nowMs)
      if (!evalRes.allowed) {
        return evalRes
      }
      tx.set(rateRef, {
        submissionTimestamps: evalRes.updatedTimestamps,
        updatedAt: Timestamp.now(),
      })
      return evalRes
    })

    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many feedback submissions. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const labSnap = await db.collection('labs').doc(user.enrolledLabId).get()
    if (!labSnap.exists) {
      return NextResponse.json(
        { error: 'Enrolled lab not found.' },
        { status: 404 }
      )
    }

    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab
    const eligibility = canStudentSubmitFeedback({
      enrolledLabId: lab.id,
      labStatus: lab.status,
      labMentorId: lab.mentorId ?? null,
    })

    if (!eligibility.allowed) {
      return NextResponse.json(
        { error: eligibility.reason },
        { status: lab.status === 'completed' ? 403 : 400 }
      )
    }

    const mentorId = lab.mentorId!
    const mentorDir = await getUnifiedMentorById(db, mentorId)
    const mentorName = mentorDir?.name ?? 'Lab Mentor'

    const feedbackId = makeFeedbackDocId(lab.id, uid, mentorId)
    const docRef = db.collection('mentorFeedback').doc(feedbackId)
    const existingSnap = await docRef.get()
    const nowTs = Timestamp.now()

    const studentName = user.fullName || user.email

    if (existingSnap.exists) {
      await docRef.update({
        labName: lab.name,
        studentName,
        mentorName,
        rating: validated.rating,
        comment: validated.comment,
        updatedAt: nowTs,
      })
    } else {
      await docRef.set({
        labId: lab.id,
        labName: lab.name,
        studentId: uid,
        studentName,
        mentorId,
        mentorName,
        rating: validated.rating,
        comment: validated.comment,
        hiddenByAdmin: false,
        createdAt: nowTs,
        updatedAt: nowTs,
      })
    }

    return NextResponse.json({
      success: true,
      submission: {
        id: feedbackId,
        mentorId,
        mentorName,
        rating: validated.rating,
        comment: validated.comment,
        updatedAtMillis: nowTs.toMillis(),
      },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
