import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { computeFounderMentorAverages } from '@/lib/feedback'
import { getMentorDirectory } from '@/lib/mentorDirectory'
import type { Lab, MentorFeedback } from '@/types'

function toMillis(ts: unknown): number | null {
  if (!ts) return null
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return null
}

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const url = new URL(request.url)
    const filterMentorId = url.searchParams.get('mentorId')?.trim() || ''
    const filterLabId = url.searchParams.get('labId')?.trim() || ''
    const hiddenFilter = url.searchParams.get('hiddenFilter')?.trim() || 'all'

    const [feedbackSnap, directory, labsSnap] = await Promise.all([
      db.collection('mentorFeedback').get(),
      getMentorDirectory(db, { activeOnly: false }),
      db.collection('labs').get(),
    ])

    const dirById = new Map(directory.map((m) => [m.uid, m]))
    const labById = new Map(
      labsSnap.docs.map((d) => [
        d.id,
        { id: d.id, ...(d.data() as Omit<Lab, 'id'>) } as Lab,
      ])
    )

    const allFeedback = feedbackSnap.docs.map(
      (d) =>
        ({
          id: d.id,
          ...(d.data() as Omit<MentorFeedback, 'id'>),
        }) as MentorFeedback
    )

    const avgRows = computeFounderMentorAverages(allFeedback)
    const avgByMentorId = new Map(avgRows.map((a) => [a.mentorId, a]))

    // Include every mentor in directory or with historical feedback
    const mentorIdsSeen = new Set<string>([
      ...directory.map((m) => m.uid),
      ...allFeedback.map((f) => f.mentorId),
    ])

    const mentorAverages = Array.from(mentorIdsSeen)
      .map((mid) => {
        const dir = dirById.get(mid)
        const stats = avgByMentorId.get(mid)
        const fallbackName =
          allFeedback.find((f) => f.mentorId === mid)?.mentorName ?? 'Mentor'
        return {
          mentorId: mid,
          mentorName: dir?.name ?? fallbackName,
          isFounder: Boolean(dir?.isFounder),
          active: dir ? dir.active : false,
          visibleCount: stats?.visibleCount ?? 0,
          hiddenCount: stats?.hiddenCount ?? 0,
          averageRating: stats?.averageRating ?? null,
        }
      })
      .filter(
        (m) =>
          (!filterMentorId || m.mentorId === filterMentorId) &&
          (m.visibleCount > 0 || m.hiddenCount > 0 || m.mentorId === filterMentorId)
      )
      .sort((a, b) => a.mentorName.localeCompare(b.mentorName))

    const serializedEntries = allFeedback
      .filter((f) => {
        if (filterMentorId && f.mentorId !== filterMentorId) return false
        if (filterLabId && f.labId !== filterLabId) return false
        if (hiddenFilter === 'visible' && f.hiddenByAdmin === true) return false
        if (hiddenFilter === 'hidden' && f.hiddenByAdmin !== true) return false
        return true
      })
      .map((f) => {
        const dir = dirById.get(f.mentorId)
        const lab = labById.get(f.labId)
        return {
          id: f.id,
          labId: f.labId,
          labName: lab?.name ?? f.labName,
          studentId: f.studentId,
          studentName: f.studentName,
          mentorId: f.mentorId,
          mentorName: dir?.name ?? f.mentorName,
          mentorActive: dir ? dir.active : false,
          mentorIsFounder: Boolean(dir?.isFounder),
          rating: f.rating,
          comment: f.comment,
          hiddenByAdmin: f.hiddenByAdmin === true,
          hiddenReason: f.hiddenReason ?? null,
          hiddenAtMillis: toMillis(f.hiddenAt),
          createdAtMillis: toMillis(f.createdAt) ?? 0,
          updatedAtMillis: toMillis(f.updatedAt) ?? 0,
        }
      })
      .sort((a, b) => b.updatedAtMillis - a.updatedAtMillis)

    const mentorsFilter = Array.from(mentorIdsSeen)
      .map((mid) => {
        const dir = dirById.get(mid)
        const fallbackName =
          allFeedback.find((f) => f.mentorId === mid)?.mentorName ?? 'Mentor'
        return {
          uid: mid,
          name: dir?.name ?? fallbackName,
          isFounder: Boolean(dir?.isFounder),
          active: dir ? dir.active : false,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))

    const labsFilter = Array.from(labById.values())
      .map((l) => ({ id: l.id, name: l.name, status: l.status }))
      .sort((a, b) => a.name.localeCompare(b.name))

    return NextResponse.json({
      entries: serializedEntries,
      mentorAverages,
      mentors: mentorsFilter,
      labs: labsFilter,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

const patchFeedbackSchema = z.discriminatedUnion('action', [
  z.object({
    feedbackId: z.string().min(1),
    action: z.literal('hide'),
    hiddenReason: z
      .string()
      .trim()
      .min(3, 'Provide a reason for hiding this feedback (at least 3 characters).'),
  }),
  z.object({
    feedbackId: z.string().min(1),
    action: z.literal('unhide'),
  }),
])

export async function PATCH(request: Request) {
  try {
    const { uid, db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = patchFeedbackSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Invalid feedback moderation data.',
        },
        { status: 400 }
      )
    }

    const docRef = db.collection('mentorFeedback').doc(parsed.data.feedbackId)
    const snap = await docRef.get()
    if (!snap.exists) {
      return NextResponse.json(
        { error: 'Feedback entry not found.' },
        { status: 404 }
      )
    }

    if (parsed.data.action === 'hide') {
      await docRef.update({
        hiddenByAdmin: true,
        hiddenReason: parsed.data.hiddenReason,
        hiddenBy: uid,
        hiddenAt: Timestamp.now(),
      })
      return NextResponse.json({ success: true, hiddenByAdmin: true })
    }

    await docRef.update({
      hiddenByAdmin: false,
      hiddenReason: FieldValue.delete(),
      hiddenBy: FieldValue.delete(),
      hiddenAt: FieldValue.delete(),
    })
    return NextResponse.json({ success: true, hiddenByAdmin: false })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
