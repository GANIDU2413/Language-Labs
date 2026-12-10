import { NextResponse } from 'next/server'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import {
  buildAnonymousMentorFeedbackView,
  FEEDBACK_MIN_COUNT_FOR_AVERAGE,
  type FeedbackSourceEntry,
} from '@/lib/feedback'
import type { MentorFeedback } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { uid, db } = await requireMentorOrAdmin(request)

    const snap = await db
      .collection('mentorFeedback')
      .where('mentorId', '==', uid)
      .get()

    const sourceEntries: FeedbackSourceEntry[] = snap.docs.map((d) => {
      const f = {
        id: d.id,
        ...(d.data() as Omit<MentorFeedback, 'id'>),
      } as MentorFeedback
      return {
        id: f.id,
        labId: f.labId,
        labName: f.labName,
        mentorId: f.mentorId,
        rating: f.rating,
        comment: f.comment,
        hiddenByAdmin: f.hiddenByAdmin === true,
        timestampMillis: toMillis(f.updatedAt) || toMillis(f.createdAt),
      }
    })

    const anonymized = buildAnonymousMentorFeedbackView(sourceEntries, uid)

    return NextResponse.json({
      ...anonymized,
      minCountForAverage: FEEDBACK_MIN_COUNT_FOR_AVERAGE,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
