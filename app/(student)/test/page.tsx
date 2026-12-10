'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { apiFetch } from '@/lib/apiClient'
import { useAuth } from '@/hooks/useAuth'
import { clearMediaCache, useMediaPreloader } from '@/hooks/useMediaPreloader'
import TestRules, { type TestLabTypeOption } from '@/components/test/TestRules'
import ReadingSection, {
  type StudentReadingQuestion,
} from '@/components/test/ReadingSection'
import VocabularySection, {
  type StudentVocabularyQuestion,
} from '@/components/test/VocabularySection'
import ListeningSection, {
  type StudentListeningQuestion,
} from '@/components/test/ListeningSection'
import SpeakingSection from '@/components/test/SpeakingSection'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import Button from '@/components/ui/Button'
import type { SpeakingQuestion, TestAnswer } from '@/types'

type Stage =
  | 'rules'
  | 'reading'
  | 'vocabulary'
  | 'listening'
  | 'speaking'
  | 'submitting'

const questionStages = ['reading', 'vocabulary', 'listening', 'speaking'] as const
type QuestionStage = (typeof questionStages)[number]

const stageLabels: Record<QuestionStage, string> = {
  reading: '📖 Reading',
  vocabulary: '📚 Vocabulary',
  listening: '🎧 Listening',
  speaking: '🎙️ Speaking',
}

interface TestInitResponse {
  labTypes: TestLabTypeOption[]
  selectedEnglishTestTypeId: string | null
  isLocked: boolean
  listening: StudentListeningQuestion[]
  hasSpeaking: boolean
  hasQuestionBank: boolean
}

interface ActiveTestQuestions {
  englishTestTypeId: string
  reading: StudentReadingQuestion[]
  vocabulary: StudentVocabularyQuestion[]
  listening: StudentListeningQuestion[]
  speaking: SpeakingQuestion
}

export default function LevelTestPage() {
  const router = useRouter()
  const { user, firebaseUser, loading: authLoading } = useAuth()

  const [stage, setStage] = useState<Stage>('rules')
  const [micGranted, setMicGranted] = useState(false)
  const [initData, setInitData] = useState<TestInitResponse | null>(null)
  const [initLoading, setInitLoading] = useState(true)
  const [initError, setInitError] = useState('')
  const [selectedTypeId, setSelectedTypeId] = useState('')
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const [activeQuestions, setActiveQuestions] =
    useState<ActiveTestQuestions | null>(null)
  const [answers, setAnswers] = useState<{
    reading: TestAnswer[]
    vocabulary: TestAnswer[]
    listening: TestAnswer[]
  }>({ reading: [], vocabulary: [], listening: [] })
  const [submitError, setSubmitError] = useState('')
  const [speakingUrl, setSpeakingUrl] = useState<string | null>(null)

  const {
    status: mediaStatus,
    progress: mediaProgress,
    totalCount: mediaTotalCount,
    loadedCount: mediaLoadedCount,
    isReady: mediaReady,
    error: mediaError,
    retry: retryMediaPreload,
  } = useMediaPreloader(initData?.listening)

  // Must be logged in to take the test
  useEffect(() => {
    if (!authLoading && !firebaseUser) router.push('/login')
  }, [authLoading, firebaseUser, router])

  const loadInit = useCallback(async () => {
    if (!firebaseUser) return
    try {
      const data = await apiFetch<TestInitResponse>('/api/test/init')
      setInitError('')
      setInitData(data)
      if (data.selectedEnglishTestTypeId) {
        setSelectedTypeId(data.selectedEnglishTestTypeId)
      }
    } catch (err) {
      setInitError(
        err instanceof Error
          ? err.message
          : 'Could not load the placement test. Please try again.'
      )
    } finally {
      setInitLoading(false)
    }
  }, [firebaseUser])

  useEffect(() => {
    if (!authLoading && firebaseUser) {
      void Promise.resolve().then(() => loadInit())
    }
  }, [authLoading, firebaseUser, loadInit])

  // Clean up media cache when leaving the test page
  useEffect(() => {
    return () => {
      clearMediaCache()
    }
  }, [])

  async function handleStartTest() {
    if (
      !mediaReady ||
      mediaStatus === 'loading' ||
      mediaStatus === 'error' ||
      initLoading ||
      !selectedTypeId
    ) {
      return
    }
    setStarting(true)
    setStartError('')
    try {
      const started = await apiFetch<ActiveTestQuestions>('/api/test/start', {
        method: 'POST',
        body: JSON.stringify({ englishTestTypeId: selectedTypeId }),
      })
      setActiveQuestions(started)
      setStage('reading')
    } catch (err) {
      setStartError(
        err instanceof Error
          ? err.message
          : 'Could not start the test. Please try again.'
      )
    } finally {
      setStarting(false)
    }
  }

  async function finishTest(speakingFileUrl: string | null) {
    setStage('submitting')
    setSubmitError('')
    setSpeakingUrl(speakingFileUrl)
    if (!firebaseUser) return

    try {
      await apiFetch('/api/test/submit', {
        method: 'POST',
        body: JSON.stringify({
          reading: answers.reading,
          vocabulary: answers.vocabulary,
          listening: answers.listening,
          speakingFileUrl,
        }),
      })

      // Notify the admin — non-blocking, results are already saved
      try {
        await fetch('/api/notify-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'speaking_review',
            studentName: user?.fullName ?? firebaseUser.email,
            studentEmail: firebaseUser.email,
            message:
              speakingFileUrl === null
                ? 'Note: the student completed the test without a speaking recording (microphone was not available).'
                : undefined,
          }),
        })
      } catch {
        // Admin email failing should never block the student
      }

      clearMediaCache()
      router.push('/test/results')
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while saving your results.'
      )
    }
  }

  if (authLoading || !firebaseUser) {
    return <LoadingSpinner size="lg" fullPage />
  }

  if (stage !== 'rules' && stage !== 'submitting' && !activeQuestions) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="max-w-md text-center text-gray-600">
          The level test isn&apos;t ready yet — please check back soon or
          contact us for help. 🧪
        </p>
      </div>
    )
  }

  const currentStep = questionStages.indexOf(stage as QuestionStage)

  return (
    <div className="min-h-screen bg-blue-light/40">
      {/* Sticky progress header during question stages */}
      {currentStep >= 0 && (
        <div className="sticky top-0 z-40 bg-lab-white/90 shadow-sm backdrop-blur">
          <div className="mx-auto max-w-2xl px-4 py-3">
            <div className="flex items-center justify-between">
              {questionStages.map((s, i) => (
                <span
                  key={s}
                  className={`text-xs font-semibold sm:text-sm ${
                    i < currentStep
                      ? 'text-electric-blue/60'
                      : i === currentStep
                        ? 'text-electric-blue'
                        : 'text-gray-300'
                  }`}
                >
                  {stageLabels[s]}
                </span>
              ))}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-blue-light">
              <motion.div
                animate={{
                  width: `${((currentStep + 1) / questionStages.length) * 100}%`,
                }}
                transition={{ duration: 0.4 }}
                className="h-full rounded-full bg-electric-blue"
              />
            </div>
          </div>
        </div>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={stage}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -16 }}
          transition={{ duration: 0.3 }}
        >
          {stage === 'rules' && (
            <TestRules
              onStart={handleStartTest}
              onMicGranted={setMicGranted}
              labTypes={initData?.labTypes ?? []}
              selectedTypeId={selectedTypeId}
              onSelectType={(id) => {
                setSelectedTypeId(id)
                setStartError('')
              }}
              isTypeLocked={initData?.isLocked ?? false}
              startError={startError}
              starting={starting}
              initError={initError}
              onRetryInit={loadInit}
              mediaStatus={mediaStatus}
              mediaProgress={mediaProgress}
              mediaTotalCount={mediaTotalCount}
              mediaLoadedCount={mediaLoadedCount}
              mediaReady={mediaReady}
              mediaError={mediaError}
              onRetryMedia={retryMediaPreload}
              questionsLoading={initLoading}
            />
          )}

          {stage === 'reading' && activeQuestions && (
            <ReadingSection
              questions={activeQuestions.reading}
              onComplete={(reading) => {
                setAnswers((a) => ({ ...a, reading }))
                setStage('vocabulary')
              }}
            />
          )}

          {stage === 'vocabulary' && activeQuestions && (
            <VocabularySection
              questions={activeQuestions.vocabulary}
              onComplete={(vocabulary) => {
                setAnswers((a) => ({ ...a, vocabulary }))
                setStage('listening')
              }}
            />
          )}

          {stage === 'listening' && activeQuestions && (
            <ListeningSection
              questions={activeQuestions.listening}
              onComplete={(listening) => {
                setAnswers((a) => ({ ...a, listening }))
                setStage('speaking')
              }}
            />
          )}

          {stage === 'speaking' && activeQuestions && firebaseUser && (
            <SpeakingSection
              userId={firebaseUser.uid}
              question={activeQuestions.speaking.question}
              micGranted={micGranted}
              onComplete={finishTest}
            />
          )}

          {stage === 'submitting' && (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
              {submitError ? (
                <>
                  <p className="max-w-md text-center text-gray-600">
                    {submitError} Don&apos;t worry — your answers are still here.
                  </p>
                  <Button onClick={() => finishTest(speakingUrl)}>
                    Try Again
                  </Button>
                </>
              ) : (
                <>
                  <LoadingSpinner size="lg" />
                  <p className="font-semibold text-deep-blue">
                    Calculating your results… 🧮
                  </p>
                </>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
