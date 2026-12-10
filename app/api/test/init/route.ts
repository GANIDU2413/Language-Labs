import { NextResponse } from 'next/server'
import { verifyRequestUser, serverErrorResponse } from '@/lib/firebase-admin'
import { isTestTypeReady } from '@/lib/labTypes'
import type { LabType, TestQuestions } from '@/types'

export async function GET(request: Request) {
  try {
    const { user, db } = await verifyRequestUser(request)

    const [typesSnap, questionsSnap] = await Promise.all([
      db.collection('labTypes').get(),
      db.collection('testQuestions').limit(1).get(),
    ])

    const bank = questionsSnap.empty
      ? null
      : (questionsSnap.docs[0].data() as TestQuestions)

    const reading = bank?.reading ?? []
    const vocabulary = bank?.vocabulary ?? []
    const listening = (bank?.listening ?? []).map((q) => ({
      id: q.id,
      imageUrl: q.imageUrl,
      audioUrl: q.audioUrl,
      question: q.question,
      options: q.options,
    }))

    const labTypes = typesSnap.docs
      .map((d) => {
        const data = d.data() as LabType
        return {
          id: d.id,
          name: data.name,
          description: data.description,
          ready: isTestTypeReady(reading, vocabulary, d.id),
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))

    const isLocked = Boolean(user.testStartedAt && user.englishTestTypeId)

    return NextResponse.json({
      labTypes,
      selectedEnglishTestTypeId: user.englishTestTypeId ?? null,
      isLocked,
      listening,
      hasSpeaking: Boolean(bank?.speaking?.question),
      hasQuestionBank: Boolean(bank),
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
