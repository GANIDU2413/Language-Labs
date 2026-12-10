import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireEnrolledStudent, serverErrorResponse } from '@/lib/firebase-admin'
import {
  buildMeetMentorEmailBody,
  computeMeetMentorCooldown,
  MEET_MENTOR_COOLDOWN_MS,
} from '@/lib/meetMentor'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import { brandedEmailHtml, sendEmail } from '@/lib/resend'
import type { Lab, LabType, MentorContactLog } from '@/types'

function toMillis(ts: unknown): number | null {
  if (!ts) return null
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return null
}

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireEnrolledStudent(request)

    if (!user.enrolledLabId) {
      return NextResponse.json(
        { error: 'You are not enrolled in a lab yet.' },
        { status: 400 }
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
    if (!lab.mentorId) {
      return NextResponse.json(
        { error: 'Mentor not assigned yet.' },
        { status: 400 }
      )
    }

    const mentor = await getUnifiedMentorById(db, lab.mentorId)
    if (!mentor || !mentor.email) {
      return NextResponse.json(
        { error: 'Mentor not assigned yet.' },
        { status: 400 }
      )
    }

    const logId = `${uid}_${mentor.uid}`
    const logRef = db.collection('mentorContactLogs').doc(logId)
    const logSnap = await logRef.get()
    const existingLog = logSnap.exists
      ? (logSnap.data() as MentorContactLog)
      : null
    const existingLastSentMillis = toMillis(existingLog?.lastSentAt)
    const cooldown = computeMeetMentorCooldown(existingLastSentMillis)

    if (!cooldown.canContact) {
      return NextResponse.json(
        {
          error:
            'You have already shared your contact details with this mentor in the last 24 hours.',
          nextAllowedAtMillis: cooldown.nextAllowedAtMillis,
        },
        { status: 429 }
      )
    }

    let labTypeName: string | null = null
    if (lab.labTypeId) {
      const typeSnap = await db.collection('labTypes').doc(lab.labTypeId).get()
      if (typeSnap.exists) {
        labTypeName = (typeSnap.data() as LabType).name
      }
    }

    const bodyHtml = buildMeetMentorEmailBody({
      mentorFirstName: mentor.firstName,
      studentName: user.fullName,
      studentEmail: user.email,
      studentPhone: user.phone,
      labName: lab.name,
      labTypeName,
      schedule: lab.schedule,
    })

    await sendEmail(
      mentor.email,
      `Student Intro: ${user.fullName} (${lab.name})`,
      brandedEmailHtml(bodyHtml)
    )

    const now = Timestamp.now()
    const nowMillis = now.toMillis()
    await logRef.set({
      studentId: uid,
      mentorId: mentor.uid,
      labId: lab.id,
      lastSentAt: now,
    })

    return NextResponse.json({
      success: true,
      lastSentAtMillis: nowMillis,
      nextAllowedAtMillis: nowMillis + MEET_MENTOR_COOLDOWN_MS,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
