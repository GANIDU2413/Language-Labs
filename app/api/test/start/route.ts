import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { verifyRequestUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  filterReadingQuestions,
  filterVocabularyQuestions,
} from '@/lib/labTypes'
import { shuffleArray } from '@/lib/utils'
import type { TestQuestions } from '@/types'

const startSchema = z.object({
  englishTestTypeId: z.string().trim().min(1, 'Please select an English Test Type.'),
})

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await verifyRequestUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = startSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'English Test Type is required.' },
        { status: 400 }
      )
    }

    const requestedTypeId = parsed.data.englishTestTypeId

    // Enforce immutability once the test has started
    if (user.testStartedAt && user.englishTestTypeId) {
      if (requestedTypeId !== user.englishTestTypeId) {
        return NextResponse.json(
          { error: 'English Test Type cannot be changed after the test has started.' },
          { status: 409 }
        )
      }
    }

    const [typeSnap, questionsSnap] = await Promise.all([
      db.collection('labTypes').doc(requestedTypeId).get(),
      db.collection('testQuestions').limit(1).get(),
    ])

    if (!typeSnap.exists) {
      return NextResponse.json(
        { error: 'Selected English Test Type no longer exists.' },
        { status: 400 }
      )
    }

    if (questionsSnap.empty) {
      return NextResponse.json(
        { error: 'The level test has not been set up yet.' },
        { status: 400 }
      )
    }

    const bank = questionsSnap.docs[0].data() as TestQuestions
    const filteredReading = filterReadingQuestions(
      bank.reading ?? [],
      requestedTypeId
    )
    const filteredVocabulary = filterVocabularyQuestions(
      bank.vocabulary ?? [],
      requestedTypeId
    )

    if (filteredReading.length === 0 || filteredVocabulary.length === 0) {
      return NextResponse.json(
        {
          error:
            'This English Test Type does not have both Reading and Vocabulary questions yet.',
        },
        { status: 400 }
      )
    }

    // Lock the English Test Type on the student's user document
    if (!user.testStartedAt || !user.englishTestTypeId) {
      await db
        .collection('users')
        .doc(uid)
        .update({
          englishTestTypeId: requestedTypeId,
          testStartedAt: Timestamp.now(),
        })
    }

    // Strip correct answers from payload sent to client
    const reading = filteredReading.map((passage) => ({
      id: passage.id,
      paragraph: passage.paragraph,
      questions: passage.questions.map((q) => ({
        id: q.id,
        question: q.question,
        options: q.options,
      })),
    }))

    const vocabulary = filteredVocabulary.map((q) => ({
      id: q.id,
      sentence: q.sentence,
      options: shuffleArray(q.options),
    }))

    const listening = (bank.listening ?? []).map((q) => ({
      id: q.id,
      imageUrl: q.imageUrl,
      audioUrl: q.audioUrl,
      question: q.question,
      options: q.options,
    }))

    return NextResponse.json({
      englishTestTypeId: requestedTypeId,
      reading,
      vocabulary,
      listening,
      speaking: bank.speaking ?? { id: 'speaking-1', question: '' },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
