import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireEnrolledStudent, serverErrorResponse } from '@/lib/firebase-admin'
import type { AttendanceRecord, Certificate, Lab, LabType, MentorProfile } from '@/types'

const TOTAL_SESSIONS = 16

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
        enrolled: false,
        isComplete: false,
        effectiveSessions: 0,
        totalSessions: TOTAL_SESSIONS,
        mentorName: 'Lab Mentor',
      })
    }

    const [labSnap, attendanceSnap, mentorSnap] = await Promise.all([
      db.collection('labs').doc(user.enrolledLabId).get(),
      db.collection('attendance').where('studentId', '==', uid).get(),
      db.collection('admins').doc('profile').get(),
    ])

    const lab = labSnap.exists
      ? ({ id: labSnap.id, ...labSnap.data() } as Lab)
      : null

    const mentorName = mentorSnap.exists
      ? `${(mentorSnap.data() as MentorProfile).firstName} ${(mentorSnap.data() as MentorProfile).lastName}`
      : 'Lab Mentor'

    if (!lab) {
      return NextResponse.json({
        enrolled: false,
        isComplete: false,
        effectiveSessions: 0,
        totalSessions: TOTAL_SESSIONS,
        mentorName,
      })
    }

    const presentCount = attendanceSnap.docs
      .map((d) => d.data() as AttendanceRecord)
      .filter((r) => r.labId === lab.id && r.present).length

    const totalSessions = lab.totalSessions || TOTAL_SESSIONS
    const effectiveSessions = Math.max(
      presentCount,
      (lab.weekCompleted ?? 0) * 2,
      lab.status === 'completed' ? totalSessions : 0
    )

    const isComplete =
      lab.status === 'completed' ||
      presentCount >= totalSessions ||
      (lab.weekCompleted ?? 0) >= Math.ceil(totalSessions / 2) ||
      effectiveSessions >= totalSessions

    let certificate: {
      id: string
      labId: string
      labName: string
      labTypeName: string | null
      issuedAtMillis: number
    } | null = null

    if (isComplete) {
      const certId = `${uid}_${lab.id}`
      const certRef = db.collection('certificates').doc(certId)
      const certSnap = await certRef.get()

      if (certSnap.exists) {
        const existing = certSnap.data() as Certificate
        certificate = {
          id: certSnap.id,
          labId: existing.labId,
          labName: existing.labName,
          labTypeName: existing.labTypeName ?? null,
          issuedAtMillis: toMillis(existing.issuedAt),
        }
      } else {
        // Snapshot the booked lab's type name at issuance time (or omit if untyped)
        let labTypeName: string | undefined
        if (lab.labTypeId) {
          const typeSnap = await db.collection('labTypes').doc(lab.labTypeId).get()
          if (typeSnap.exists) {
            labTypeName = (typeSnap.data() as LabType).name
          }
        }
        const now = Timestamp.now()
        const newCert = {
          studentId: uid,
          labId: lab.id,
          labName: lab.name,
          ...(labTypeName ? { labTypeName } : {}),
          issuedAt: now,
        }
        await certRef.set(newCert)
        certificate = {
          id: certId,
          labId: lab.id,
          labName: lab.name,
          labTypeName: labTypeName ?? null,
          issuedAtMillis: now.toMillis(),
        }
      }
    }

    return NextResponse.json({
      enrolled: true,
      isComplete,
      effectiveSessions,
      totalSessions,
      mentorName,
      lab: {
        id: lab.id,
        name: lab.name,
        startDateMillis: toMillis(lab.startDate),
      },
      certificate,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { uid, db } = await requireEnrolledStudent(request)
    await db.collection('users').doc(uid).update({ certificateEmailSent: true })
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
