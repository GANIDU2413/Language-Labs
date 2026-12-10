import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { verifyRequestUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  filterReadingQuestions,
  filterVocabularyQuestions,
  scoreListeningQuestions,
  scoreReadingQuestions,
  scoreVocabularyQuestions,
} from '@/lib/labTypes'
import type { TestQuestions } from '@/types'

const answerSchema = z.object({
  questionId: z.string().min(1),
  selectedAnswer: z.union([z.number(), z.string()]),
})

const submitSchema = z.object({
  reading: z.array(answerSchema),
  vocabulary: z.array(answerSchema),
  listening: z.array(answerSchema),
  speakingFileUrl: z.string().nullable(),
})

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await verifyRequestUser(request)

    if (!user.englishTestTypeId || !user.testStartedAt) {
      return NextResponse.json(
        { error: 'Please start the test and choose an English Test Type first.' },
        { status: 400 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const parsed = submitSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid test submission payload.' },
        { status: 400 }
      )
    }

    const questionsSnap = await db.collection('testQuestions').limit(1).get()
    if (questionsSnap.empty) {
      return NextResponse.json(
        { error: 'Question bank not found.' },
        { status: 400 }
      )
    }

    const bank = questionsSnap.docs[0].data() as TestQuestions
    const filteredReading = filterReadingQuestions(
      bank.reading ?? [],
      user.englishTestTypeId
    )
    const filteredVocabulary = filterVocabularyQuestions(
      bank.vocabulary ?? [],
      user.englishTestTypeId
    )

    if (filteredReading.length === 0 || filteredVocabulary.length === 0) {
      return NextResponse.json(
        { error: 'No Reading or Vocabulary questions exist for your test type.' },
        { status: 400 }
      )
    }

    const readingScore = scoreReadingQuestions(
      filteredReading,
      parsed.data.reading
    )
    const vocabularyScore = scoreVocabularyQuestions(
      filteredVocabulary,
      parsed.data.vocabulary
    )
    const listeningScore = scoreListeningQuestions(
      bank.listening ?? [],
      parsed.data.listening
    )

    const now = Timestamp.now()
    const resultData = {
      studentId: uid,
      englishTestTypeId: user.englishTestTypeId,
      readingScore,
      vocabularyScore,
      listeningScore,
      speakingScore: null,
      speakingFileUrl: parsed.data.speakingFileUrl,
      reviewedByAdmin: false,
      createdAt: now,
    }

    const ref = await db.collection('testResults').add(resultData)
    await db.collection('users').doc(uid).update({ testTakenAt: now })

    return NextResponse.json({
      id: ref.id,
      englishTestTypeId: user.englishTestTypeId,
      readingScore,
      vocabularyScore,
      listeningScore,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
