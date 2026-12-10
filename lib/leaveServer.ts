import { Timestamp, type Firestore } from 'firebase-admin/firestore'
import { getMentorDirectory } from '@/lib/mentorDirectory'
import {
  computeLabSessionDates,
  resolveLabSchedule,
  toColomboDateString,
} from '@/lib/schedule'
import { resolveLabSessionsOrEmpty } from '@/lib/mentorAccess'
import {
  isSubstituteAvailableForSession,
  type SessionInterval,
} from '@/lib/leave'
import { sendEmail } from '@/lib/resend'
import type {
  Booking,
  Lab,
  LeaveAffectedSessionSummary,
  LeaveRequest,
  LeaveSessionOverride,
  UnifiedMentor,
} from '@/types'

function toDateOrNull(ts: unknown): Date | null {
  if (!ts) return null
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate()
  }
  return null
}

function formatTimeLabel(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Colombo',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export interface AffectedSessionDetail extends LeaveAffectedSessionSummary {
  startAtMs: number
  endAtMs: number
}

/**
 * Finds all non-completed sessions for `mentorId` within `[startDate, endDate]`.
 */
export async function getAffectedSessionsForMentorRange(
  db: Firestore,
  mentorId: string,
  startDate: string,
  endDate: string
): Promise<AffectedSessionDetail[]> {
  const labsSnap = await db
    .collection('labs')
    .where('mentorId', '==', mentorId)
    .get()

  const affected: AffectedSessionDetail[] = []
  for (const docSnap of labsSnap.docs) {
    const lab = { id: docSnap.id, ...(docSnap.data() as Omit<Lab, 'id'>) } as Lab
    if (lab.status === 'completed') continue
    const { sessions } = resolveLabSessionsOrEmpty(lab)
    for (const s of sessions) {
      if (s.dateYmd >= startDate && s.dateYmd <= endDate) {
        affected.push({
          labId: lab.id,
          labName: lab.name,
          sessionNumber: s.sessionNumber,
          sessionDate: s.dateYmd,
          startTimeLabel: `${formatTimeLabel(s.startAt)} — ${formatTimeLabel(s.endAt)}`,
          startAtMs: s.startAt.getTime(),
          endAtMs: s.endAt.getTime(),
        })
      }
    }
  }

  affected.sort((a, b) => a.startAtMs - b.startAtMs)
  return affected
}

export interface SubstituteCandidateOption {
  uid: string
  name: string
  isFounder: boolean
  available: boolean
  reason?: string
}

/**
 * Preloads active labs, overrides, and approved leaves to evaluate substitute availability.
 */
export async function buildAvailabilityContext(db: Firestore) {
  const [directory, labsSnap, overridesSnap, approvedLeavesSnap] =
    await Promise.all([
      getMentorDirectory(db, { activeOnly: true }),
      db.collection('labs').get(),
      db.collection('leaveSessionOverrides').get(),
      db.collection('leaveRequests').where('status', '==', 'approved').get(),
    ])

  const labs = labsSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<Lab, 'id'>) }) as Lab
  )
  const overrides = overridesSnap.docs.map(
    (d) =>
      ({
        id: d.id,
        ...(d.data() as Omit<LeaveSessionOverride, 'id'>),
      }) as LeaveSessionOverride
  )
  const approvedLeaves = approvedLeavesSnap.docs.map(
    (d) =>
      ({
        id: d.id,
        ...(d.data() as Omit<LeaveRequest, 'id'>),
      }) as LeaveRequest
  )

  const scheduledByMentor = new Map<string, SessionInterval[]>()
  const sessionIntervalByKey = new Map<string, SessionInterval>()

  const pushInterval = (mentorId: string, interval: SessionInterval) => {
    const list = scheduledByMentor.get(mentorId) ?? []
    list.push(interval)
    scheduledByMentor.set(mentorId, list)
  }

  for (const lab of labs) {
    if (lab.status === 'completed') continue
    const resolved = resolveLabSchedule(lab)
    const startDt = toDateOrNull(lab.startDate)
    if (!resolved.schedule || !startDt) continue
    const sessions = computeLabSessionDates(
      startDt,
      lab.totalSessions || 16,
      resolved.schedule
    )
    for (const s of sessions) {
      const interval: SessionInterval = {
        labId: lab.id,
        labName: lab.name,
        dateYmd: s.dateYmd,
        startAtMs: s.startAt.getTime(),
        endAtMs: s.endAt.getTime(),
      }
      sessionIntervalByKey.set(`${lab.id}_${s.dateYmd}`, interval)
      if (lab.mentorId) {
        pushInterval(lab.mentorId, interval)
      }
    }
  }

  // Also include existing substitute commitments so the same mentor isn't double-booked
  for (const ov of overrides) {
    if (ov.resolution === 'substituted' && ov.substituteMentorId) {
      const interval = sessionIntervalByKey.get(`${ov.labId}_${ov.sessionDate}`)
      if (interval) {
        pushInterval(ov.substituteMentorId, interval)
      }
    }
  }

  return {
    directory,
    labs,
    overrides,
    approvedLeaves,
    scheduledByMentor,
  }
}

export function getSubstituteCandidatesForSession(params: {
  directory: UnifiedMentor[]
  scheduledByMentor: Map<string, SessionInterval[]>
  approvedLeaves: LeaveRequest[]
  originalMentorId: string
  targetSession: SessionInterval
}): SubstituteCandidateOption[] {
  const {
    directory,
    scheduledByMentor,
    approvedLeaves,
    originalMentorId,
    targetSession,
  } = params

  return directory
    .filter((m) => m.uid !== originalMentorId)
    .map((candidate) => {
      const check = isSubstituteAvailableForSession({
        candidateMentorId: candidate.uid,
        originalMentorId,
        candidateActive: candidate.active,
        targetSession,
        candidateScheduledSessions: scheduledByMentor.get(candidate.uid) ?? [],
        approvedLeaves,
      })
      return {
        uid: candidate.uid,
        name: candidate.name,
        isFounder: candidate.isFounder,
        available: check.available,
        ...(check.available ? {} : { reason: check.reason }),
      }
    })
}

export interface SessionResolutionInput {
  labId: string
  sessionDate: string
  resolution: 'substituted' | 'not_held'
  substituteMentorId?: string
}

/**
 * Validates per-session resolutions, creates `leaveSessionOverrides`, and notifies students
 * for any sessions marked "Not held" and substitutes assigned to sessions.
 */
export async function validateAndBuildOverrides(params: {
  db: Firestore
  leaveRequestId: string
  originalMentorId: string
  affectedSessions: AffectedSessionDetail[]
  resolutions: SessionResolutionInput[]
}) {
  const {
    db,
    leaveRequestId,
    originalMentorId,
    affectedSessions,
    resolutions,
  } = params

  const resolutionMap = new Map<string, SessionResolutionInput>()
  for (const r of resolutions) {
    resolutionMap.set(`${r.labId}_${r.sessionDate}`, r)
  }

  const ctx = await buildAvailabilityContext(db)
  const dirById = new Map(ctx.directory.map((m) => [m.uid, m]))

  const updatedAffected: LeaveAffectedSessionSummary[] = []
  const overrideWrites: {
    docId: string
    data: Omit<LeaveSessionOverride, 'id' | 'createdAt'> & {
      createdAt: Timestamp
    }
  }[] = []
  const notHeldNotifications: {
    labId: string
    labName: string
    sessionNumber: number
    sessionDate: string
    startTimeLabel: string
  }[] = []
  const substituteNotifications: {
    substitute: UnifiedMentor
    labName: string
    sessionNumber: number
    sessionDate: string
    startTimeLabel: string
  }[] = []

  // Track newly assigned substitute commitments inside this same approval batch
  const newlyAssignedForSub = new Map<string, SessionInterval[]>()

  const nowTs = Timestamp.now()

  for (const session of affectedSessions) {
    const key = `${session.labId}_${session.sessionDate}`
    const choice = resolutionMap.get(key)
    if (!choice) {
      throw new Error(
        `Missing resolution for ${session.labName} on ${session.sessionDate}.`
      )
    }

    if (choice.resolution === 'not_held') {
      updatedAffected.push({
        labId: session.labId,
        labName: session.labName,
        sessionNumber: session.sessionNumber,
        sessionDate: session.sessionDate,
        startTimeLabel: session.startTimeLabel,
        resolution: 'not_held',
      })
      overrideWrites.push({
        docId: key,
        data: {
          leaveRequestId,
          labId: session.labId,
          sessionDate: session.sessionDate,
          sessionNumber: session.sessionNumber,
          originalMentorId,
          resolution: 'not_held',
          createdAt: nowTs,
        },
      })
      notHeldNotifications.push({
        labId: session.labId,
        labName: session.labName,
        sessionNumber: session.sessionNumber,
        sessionDate: session.sessionDate,
        startTimeLabel: session.startTimeLabel,
      })
      continue
    }

    // resolution === 'substituted'
    const subId = choice.substituteMentorId?.trim()
    if (!subId) {
      throw new Error(
        `Choose a substitute mentor for ${session.labName} on ${session.sessionDate}.`
      )
    }

    const sub = dirById.get(subId)
    if (!sub) {
      throw new Error(`Selected substitute mentor (${subId}) is not active.`)
    }

    const targetInterval: SessionInterval = {
      labId: session.labId,
      labName: session.labName,
      dateYmd: session.sessionDate,
      startAtMs: session.startAtMs,
      endAtMs: session.endAtMs,
    }

    const existingForSub = [
      ...(ctx.scheduledByMentor.get(subId) ?? []),
      ...(newlyAssignedForSub.get(subId) ?? []),
    ]

    const check = isSubstituteAvailableForSession({
      candidateMentorId: subId,
      originalMentorId,
      candidateActive: sub.active,
      targetSession: targetInterval,
      candidateScheduledSessions: existingForSub,
      approvedLeaves: ctx.approvedLeaves,
    })

    if (!check.available) {
      throw new Error(`${sub.name} cannot substitute: ${check.reason}`)
    }

    const subNewList = newlyAssignedForSub.get(subId) ?? []
    subNewList.push(targetInterval)
    newlyAssignedForSub.set(subId, subNewList)

    updatedAffected.push({
      labId: session.labId,
      labName: session.labName,
      sessionNumber: session.sessionNumber,
      sessionDate: session.sessionDate,
      startTimeLabel: session.startTimeLabel,
      resolution: 'substituted',
      substituteMentorId: sub.uid,
      substituteMentorName: sub.name,
    })

    overrideWrites.push({
      docId: key,
      data: {
        leaveRequestId,
        labId: session.labId,
        sessionDate: session.sessionDate,
        sessionNumber: session.sessionNumber,
        originalMentorId,
        resolution: 'substituted',
        substituteMentorId: sub.uid,
        createdAt: nowTs,
      },
    })

    substituteNotifications.push({
      substitute: sub,
      labName: session.labName,
      sessionNumber: session.sessionNumber,
      sessionDate: session.sessionDate,
      startTimeLabel: session.startTimeLabel,
    })
  }

  // Write overrides in batch
  if (overrideWrites.length > 0) {
    const batch = db.batch()
    for (const item of overrideWrites) {
      batch.set(
        db.collection('leaveSessionOverrides').doc(item.docId),
        item.data
      )
    }
    await batch.commit()
  }

  // Dispatch non-blocking notifications
  for (const nh of notHeldNotifications) {
    try {
      const bookingsSnap = await db
        .collection('bookings')
        .where('labId', '==', nh.labId)
        .where('paymentStatus', '==', 'confirmed')
        .get()

      const emails = Array.from(
        new Set(
          bookingsSnap.docs
            .map((d) => (d.data() as Booking).studentEmail)
            .filter(Boolean)
        )
      )

      if (emails.length > 0) {
        const html = `
          <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0A1628;">
            <div style="background:#0A1628;color:#FFFFFF;padding:20px 24px;border-radius:10px 10px 0 0;">
              <h2 style="margin:0;font-size:18px;">Session Notice — Language Labs</h2>
            </div>
            <div style="border:1px solid #E6F1FB;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
              <p>Hello,</p>
              <p>Please note that the following scheduled session for <strong>${nh.labName}</strong> will <strong>not be held</strong>:</p>
              <div style="background:#E6F1FB;padding:14px 16px;border-radius:8px;margin:16px 0;">
                <p style="margin:0 0 6px;"><strong>Session:</strong> Session ${nh.sessionNumber}</p>
                <p style="margin:0 0 6px;"><strong>Date:</strong> ${nh.sessionDate}</p>
                <p style="margin:0;"><strong>Time (Sri Lanka):</strong> ${nh.startTimeLabel}</p>
              </div>
              <p style="font-size:14px;color:#334155;">We apologize for any inconvenience. Your mentor will share any makeup details via your dashboard.</p>
            </div>
          </div>
        `
        await sendEmail(
          emails,
          `Session Notice: ${nh.labName} (${nh.sessionDate}) Not Held`,
          html
        )
      }
    } catch (err) {
      console.error('Failed to send not-held session notification:', err)
    }
  }

  for (const subNote of substituteNotifications) {
    if (!subNote.substitute.email) continue
    try {
      const html = `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#0A1628;">
          <div style="background:#0A1628;color:#FFFFFF;padding:20px 24px;border-radius:10px 10px 0 0;">
            <h2 style="margin:0;font-size:18px;">Substitute Session Assigned</h2>
          </div>
          <div style="border:1px solid #E6F1FB;border-top:none;padding:24px;border-radius:0 0 10px 10px;">
            <p>Hello ${subNote.substitute.name},</p>
            <p>You have been assigned as a substitute mentor for the following session:</p>
            <div style="background:#E6F1FB;padding:14px 16px;border-radius:8px;margin:16px 0;">
              <p style="margin:0 0 6px;"><strong>Lab:</strong> ${subNote.labName}</p>
              <p style="margin:0 0 6px;"><strong>Session:</strong> Session ${subNote.sessionNumber}</p>
              <p style="margin:0 0 6px;"><strong>Date:</strong> ${subNote.sessionDate}</p>
              <p style="margin:0;"><strong>Time (Sri Lanka):</strong> ${subNote.startTimeLabel}</p>
            </div>
            <p style="font-size:14px;color:#334155;">This session is now accessible in your Mentor Portal for check-in, Zoom links, and student attendance on that date.</p>
          </div>
        </div>
      `
      await sendEmail(
        subNote.substitute.email,
        `Substitute Assignment: ${subNote.labName} on ${subNote.sessionDate}`,
        html
      )
    } catch (err) {
      console.error('Failed to send substitute assignment email:', err)
    }
  }

  return {
    updatedAffected,
    todayYmd: toColomboDateString(new Date()),
  }
}
