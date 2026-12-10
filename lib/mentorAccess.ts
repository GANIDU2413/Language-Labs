import type { Firestore } from 'firebase-admin/firestore'
import { computeLabSessionDates, resolveLabSchedule } from '@/lib/schedule'
import type { Lab, LeaveSessionOverride, User } from '@/types'

export interface LabSessionAccess {
  allowed: boolean
  isAdmin: boolean
  isAssignedMentor: boolean
  isSubstituteForDate: boolean
  override?: LeaveSessionOverride | null
}

/**
 * Checks whether a caller (`user`) can access a lab (or a specific session date on that lab).
 * - Admin (Founder): always allowed across all labs.
 * - Assigned mentor (`lab.mentorId === uid`): allowed for their own lab.
 * - Approved substitute: allowed ONLY for the specific sessionDate covered by an override.
 */
export async function checkMentorLabAccess(params: {
  db: Firestore
  user: User
  lab: Lab
  sessionDateYmd?: string
}): Promise<LabSessionAccess> {
  const { db, user, lab, sessionDateYmd } = params

  if (user.role === 'admin') {
    const override = sessionDateYmd
      ? await getOverrideForSession(db, lab.id, sessionDateYmd)
      : null
    return {
      allowed: true,
      isAdmin: true,
      isAssignedMentor: lab.mentorId === user.uid,
      isSubstituteForDate:
        Boolean(override && override.resolution === 'substituted' && override.substituteMentorId === user.uid),
      override,
    }
  }

  if (user.role !== 'mentor') {
    return {
      allowed: false,
      isAdmin: false,
      isAssignedMentor: false,
      isSubstituteForDate: false,
    }
  }

  if (lab.mentorId === user.uid) {
    const override = sessionDateYmd
      ? await getOverrideForSession(db, lab.id, sessionDateYmd)
      : null
    return {
      allowed: true,
      isAdmin: false,
      isAssignedMentor: true,
      isSubstituteForDate: false,
      override,
    }
  }

  if (sessionDateYmd) {
    const override = await getOverrideForSession(db, lab.id, sessionDateYmd)
    if (
      override &&
      override.resolution === 'substituted' &&
      override.substituteMentorId === user.uid
    ) {
      return {
        allowed: true,
        isAdmin: false,
        isAssignedMentor: false,
        isSubstituteForDate: true,
        override,
      }
    }
  }

  return {
    allowed: false,
    isAdmin: false,
    isAssignedMentor: false,
    isSubstituteForDate: false,
  }
}

export async function getOverrideForSession(
  db: Firestore,
  labId: string,
  sessionDateYmd: string
): Promise<LeaveSessionOverride | null> {
  const snap = await db
    .collection('leaveSessionOverrides')
    .where('labId', '==', labId)
    .where('sessionDate', '==', sessionDateYmd)
    .limit(1)
    .get()
  if (snap.empty) return null
  return {
    id: snap.docs[0].id,
    ...(snap.docs[0].data() as Omit<LeaveSessionOverride, 'id'>),
  }
}

export function resolveLabSessionsOrEmpty(lab: Lab) {
  const resolved = resolveLabSchedule(lab)
  if (!resolved.schedule) {
    return { needsReview: true, sessions: [] }
  }
  const sessions = computeLabSessionDates(
    lab.startDate.toDate(),
    lab.totalSessions || 16,
    resolved.schedule
  )
  return { needsReview: false, sessions }
}
