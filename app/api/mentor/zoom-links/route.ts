import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import {
  checkMentorLabAccess,
  resolveLabSessionsOrEmpty,
} from '@/lib/mentorAccess'
import { isValidZoomUrl } from '@/lib/sessions'
import type { Lab, LeaveSessionOverride, SessionZoomLink } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)

    const [labsSnap, subOverridesSnap] = await Promise.all([
      user.role === 'admin'
        ? db.collection('labs').get()
        : db.collection('labs').where('mentorId', '==', uid).get(),
      db
        .collection('leaveSessionOverrides')
        .where('substituteMentorId', '==', uid)
        .get(),
    ])

    const labsMap = new Map<string, Lab>()
    for (const d of labsSnap.docs) {
      const l = { id: d.id, ...(d.data() as Omit<Lab, 'id'>) }
      if (l.status !== 'completed') {
        labsMap.set(l.id, l)
      }
    }

    const subDatesByLab = new Map<string, Set<string>>()
    for (const d of subOverridesSnap.docs) {
      const ov = d.data() as LeaveSessionOverride
      if (ov.resolution === 'substituted') {
        if (!subDatesByLab.has(ov.labId)) subDatesByLab.set(ov.labId, new Set())
        subDatesByLab.get(ov.labId)!.add(ov.sessionDate)
      }
    }

    const extraLabIds = Array.from(subDatesByLab.keys()).filter(
      (id) => !labsMap.has(id)
    )
    if (extraLabIds.length > 0) {
      const extraSnaps = await Promise.all(
        extraLabIds.map((id) => db.collection('labs').doc(id).get())
      )
      for (const s of extraSnaps) {
        if (s.exists) {
          const l = { id: s.id, ...(s.data() as Omit<Lab, 'id'>) }
          if (l.status !== 'completed') labsMap.set(l.id, l)
        }
      }
    }

    const labIds = Array.from(labsMap.keys())
    const zoomSnaps = await Promise.all(
      labIds.map((id) =>
        db.collection('sessionZoomLinks').where('labId', '==', id).get()
      )
    )

    const zoomByKey = new Map<string, SessionZoomLink>()
    for (const snap of zoomSnaps) {
      for (const d of snap.docs) {
        const z = { id: d.id, ...(d.data() as Omit<SessionZoomLink, 'id'>) }
        zoomByKey.set(`${z.labId}_${z.sessionDate}`, z)
      }
    }

    const labs = Array.from(labsMap.values()).map((lab) => {
      const isOwnerOrAdmin = user.role === 'admin' || lab.mentorId === uid
      const { needsReview, sessions } = resolveLabSessionsOrEmpty(lab)
      const subDates = subDatesByLab.get(lab.id)
      const visibleSessions = isOwnerOrAdmin
        ? sessions
        : sessions.filter((s) => subDates?.has(s.dateYmd))

      return {
        id: lab.id,
        name: lab.name,
        schedule: lab.schedule,
        status: lab.status,
        needsScheduleReview: needsReview,
        sessions: visibleSessions.map((s) => {
          const z = zoomByKey.get(`${lab.id}_${s.dateYmd}`)
          return {
            sessionNumber: s.sessionNumber,
            weekNumber: s.weekNumber,
            dateYmd: s.dateYmd,
            startAtMillis: s.startAt.getTime(),
            endAtMillis: s.endAt.getTime(),
            zoomUrl: z?.zoomUrl ?? null,
            note: z?.note ?? null,
            version: z?.version ?? 0,
            updatedAtMillis: z ? toMillis(z.updatedAt) : null,
            updatedByName: z?.updatedByName ?? null,
          }
        }),
      }
    })

    return NextResponse.json({ labs })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

const putZoomSchema = z.object({
  labId: z.string().trim().min(1, 'Select a lab'),
  sessionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a valid session date'),
  zoomUrl: z
    .string()
    .trim()
    .refine(isValidZoomUrl, 'Enter a valid http(s) Zoom meeting link'),
  note: z.string().trim().max(240).optional(),
})

export async function PUT(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const body = await request.json().catch(() => ({}))
    const parsed = putZoomSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid Zoom link payload' },
        { status: 400 }
      )
    }

    const { labId, sessionDate, zoomUrl, note } = parsed.data
    const labSnap = await db.collection('labs').doc(labId).get()
    if (!labSnap.exists) {
      return NextResponse.json({ error: 'Lab not found.' }, { status: 404 })
    }
    const lab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab

    const access = await checkMentorLabAccess({
      db,
      user,
      lab,
      sessionDateYmd: sessionDate,
    })

    if (!access.allowed) {
      return NextResponse.json(
        { error: 'You can only manage Zoom links for your own labs.' },
        { status: 403 }
      )
    }

    const { sessions } = resolveLabSessionsOrEmpty(lab)
    const matchedSession = sessions.find((s) => s.dateYmd === sessionDate)

    const docId = `${labId}_${sessionDate}`
    const docRef = db.collection('sessionZoomLinks').doc(docId)
    const existingSnap = await docRef.get()
    const now = Timestamp.now()

    const prevVersion = existingSnap.exists
      ? ((existingSnap.data() as SessionZoomLink).version ?? 1)
      : 0
    const nextVersion = prevVersion + 1

    const payload = {
      labId,
      ...(matchedSession ? { sessionNumber: matchedSession.sessionNumber } : {}),
      sessionDate,
      zoomUrl,
      ...(note ? { note } : {}),
      updatedBy: uid,
      updatedByName: user.fullName || 'Mentor',
      version: nextVersion,
      createdAt: existingSnap.exists
        ? (existingSnap.data() as SessionZoomLink).createdAt
        : now,
      updatedAt: now,
    }

    await docRef.set(payload)

    return NextResponse.json({
      success: true,
      link: {
        id: docId,
        ...payload,
        updatedAtMillis: now.toMillis(),
      },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
