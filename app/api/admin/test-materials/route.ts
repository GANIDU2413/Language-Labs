import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'

const mcQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
})

const readingQuestionSchema = z
  .object({
    id: z.string().min(1),
    paragraph: z.string().min(1),
    questions: z.array(mcQuestionSchema).min(1),
    applyToAllLabTypes: z.boolean().optional(),
    labTypeIds: z.array(z.string().min(1)).optional(),
  })
  .superRefine((q, ctx) => {
    if (
      q.applyToAllLabTypes === false &&
      (!q.labTypeIds || q.labTypeIds.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['labTypeIds'],
        message: 'Each reading question must target at least one Lab Type or All Lab Types.',
      })
    }
  })

const vocabularyQuestionSchema = z
  .object({
    id: z.string().min(1),
    sentence: z.string().min(1),
    correctAnswer: z.string().min(1),
    options: z.array(z.string().min(1)).length(4),
    applyToAllLabTypes: z.boolean().optional(),
    labTypeIds: z.array(z.string().min(1)).optional(),
  })
  .superRefine((q, ctx) => {
    if (
      q.applyToAllLabTypes === false &&
      (!q.labTypeIds || q.labTypeIds.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['labTypeIds'],
        message: 'Each vocabulary question must target at least one Lab Type or All Lab Types.',
      })
    }
  })

const listeningQuestionSchema = z.object({
  id: z.string().min(1),
  imageUrl: z.string().min(1),
  audioUrl: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
})

const speakingQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(5),
})

const updateTestMaterialsSchema = z.object({
  docId: z.string().min(1).default('level-test'),
  reading: z.array(readingQuestionSchema).optional(),
  vocabulary: z.array(vocabularyQuestionSchema).optional(),
  listening: z.array(listeningQuestionSchema).optional(),
  speaking: speakingQuestionSchema.optional(),
})

export async function PUT(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = updateTestMaterialsSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid test material data' },
        { status: 400 }
      )
    }

    const { docId, reading, vocabulary, listening, speaking } = parsed.data

    // Verify all referenced labTypeIds exist
    const referencedIds = new Set<string>()
    for (const rq of reading ?? []) {
      if (rq.applyToAllLabTypes !== true) {
        for (const tid of rq.labTypeIds ?? []) referencedIds.add(tid)
      }
    }
    for (const vq of vocabulary ?? []) {
      if (vq.applyToAllLabTypes !== true) {
        for (const tid of vq.labTypeIds ?? []) referencedIds.add(tid)
      }
    }

    if (referencedIds.size > 0) {
      const snaps = await Promise.all(
        Array.from(referencedIds).map((id) =>
          db.collection('labTypes').doc(id).get()
        )
      )
      if (snaps.some((s) => !s.exists)) {
        return NextResponse.json(
          { error: 'One or more selected Lab Types do not exist.' },
          { status: 400 }
        )
      }
    }

    const update: Record<string, unknown> = {
      updatedAt: Timestamp.now(),
    }
    if (reading !== undefined) update.reading = reading
    if (vocabulary !== undefined) update.vocabulary = vocabulary
    if (listening !== undefined) update.listening = listening
    if (speaking !== undefined) update.speaking = speaking

    await db.collection('testQuestions').doc(docId).set(update, { merge: true })
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
