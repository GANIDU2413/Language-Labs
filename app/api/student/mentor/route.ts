import { NextResponse } from 'next/server'
import { requireEnrolledStudent, serverErrorResponse } from '@/lib/firebase-admin'
import { computeMeetMentorCooldown } from '@/lib/meetMentor'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import type { Lab, MentorContactLog } from '@/types'

function toMillis(ts: unknown): number | null {
  if (!ts) return null
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return null
}

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireEnrolledStudent(request)

    if (!user.enrolledLabId) {
      return NextResponse.json({
        mentor: null,
        canContact: false,
        lastSentAtMillis: null,
        nextAllowedAtMillis: null,
      })
    }

    const labSnap = await db.collection('labs').doc(user.enrolledLabId).get()
    if (!labSnap.exists) {
      return NextResponse.json({
        mentor: null,
        canContact: false,
        lastSentAtMillis: null,
        nextAllowedAtMillis: null,
      })
    }

    const lab = labSnap.data() as Lab
    if (!lab.mentorId) {
      return NextResponse.json({
        mentor: null,
        canContact: false,
        lastSentAtMillis: null,
        nextAllowedAtMillis: null,
      })
    }

    const mentor = await getUnifiedMentorById(db, lab.mentorId)
    if (!mentor) {
      return NextResponse.json({
        mentor: null,
        canContact: false,
        lastSentAtMillis: null,
        nextAllowedAtMillis: null,
      })
    }

    const logId = `${uid}_${mentor.uid}`
    const logSnap = await db.collection('mentorContactLogs').doc(logId).get()
    const logData = logSnap.exists ? (logSnap.data() as MentorContactLog) : null
    const lastSentAtMillis = toMillis(logData?.lastSentAt)
    const { canContact, nextAllowedAtMillis } =
      computeMeetMentorCooldown(lastSentAtMillis)

    return NextResponse.json({
      mentor: {
        uid: mentor.uid,
        name: mentor.name,
        photoUrl: mentor.photoUrl ?? null,
        experience: mentor.experience ?? null,
        isFounder: mentor.isFounder,
      },
      canContact,
      lastSentAtMillis,
      nextAllowedAtMillis,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
