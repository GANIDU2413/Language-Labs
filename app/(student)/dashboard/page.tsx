'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { apiFetch } from '@/lib/apiClient'
import { getDocument, queryCollection } from '@/lib/firestore'
import { COURSE_MODULES, formatDate } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import { toast } from '@/hooks/useToast'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import { CardGridSkeleton, Skeleton } from '@/components/ui/Skeleton'
import type { AttendanceRecord, Booking, Lab, LabType } from '@/types'

interface StudentMentorState {
  mentor: {
    uid: string
    name: string
    photoUrl: string | null
    experience: string | null
    isFounder: boolean
  } | null
  canContact: boolean
  lastSentAtMillis: number | null
  nextAllowedAtMillis: number | null
}

/** Estimated session date: two sessions per week from the start date */
function sessionDate(lab: Lab, sessionNumber: number): Date {
  const week = Math.ceil(sessionNumber / 2)
  const date = lab.startDate.toDate()
  date.setDate(date.getDate() + (week - 1) * 7 + (sessionNumber % 2 === 0 ? 3 : 0))
  return date
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

type SessionStatus = 'completed' | 'missed' | 'today' | 'upcoming'

interface StudentZoomLinkItem {
  id: string
  labId: string
  sessionNumber: number | null
  sessionDate: string
  zoomUrl: string
  note: string | null
  updatedByName: string
  version: number
  updatedAtMillis: number
}

interface StudentZoomLinksState {
  todayYmd: string
  links: StudentZoomLinkItem[]
}

interface StudentFeedbackSubmissionItem {
  id: string
  mentorId: string
  mentorName: string
  rating: number
  comment: string
  updatedAtMillis: number
}

interface StudentFeedbackState {
  hasLab: boolean
  lab: { id: string; name: string; status: string } | null
  currentMentor: {
    uid: string
    name: string
    active: boolean
    isFounder: boolean
  } | null
  canSubmit: boolean
  blockedReason: string | null
  currentSubmission: StudentFeedbackSubmissionItem | null
  previousSubmissions: StudentFeedbackSubmissionItem[]
  maxCommentLength: number
}

export default function DashboardPage() {
  const { user, firebaseUser } = useAuth()
  const [lab, setLab] = useState<Lab | null>(null)
  const [labTypeName, setLabTypeName] = useState<string | null>(null)
  const [booking, setBooking] = useState<Booking | null>(null)
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [mentorInfo, setMentorInfo] = useState<StudentMentorState | null>(null)
  const [zoomState, setZoomState] = useState<StudentZoomLinksState | null>(null)
  const [seenZoomVersions, setSeenZoomVersions] = useState<Record<string, number>>({})
  const [feedbackState, setFeedbackState] = useState<StudentFeedbackState | null>(null)
  const [feedbackRating, setFeedbackRating] = useState<number>(0)
  const [feedbackComment, setFeedbackComment] = useState<string>('')
  const [feedbackBusy, setFeedbackBusy] = useState<boolean>(false)
  const [feedbackError, setFeedbackError] = useState<string>('')
  const [contactBusy, setContactBusy] = useState(false)
  const [contactSuccess, setContactSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const loadData = useCallback(async () => {
    if (!user || !firebaseUser) return
    if (!user.enrolledLabId) {
      setLoading(false)
      return
    }
    try {
      const [labDoc, bookings, records, mentorRes, zoomRes, feedbackRes] = await Promise.all([
        getDocument<Lab>('labs', user.enrolledLabId),
        queryCollection<Booking>('bookings', 'studentId', '==', firebaseUser.uid),
        queryCollection<AttendanceRecord>(
          'attendance',
          'studentId',
          '==',
          firebaseUser.uid
        ),
        apiFetch<StudentMentorState>('/api/student/mentor').catch(() => null),
        apiFetch<StudentZoomLinksState>('/api/student/zoom-links').catch(() => null),
        apiFetch<StudentFeedbackState>('/api/student/feedback').catch(() => null),
      ])
      setFetchError(false)
      setLab(labDoc)
      if (labDoc?.labTypeId) {
        const typeDoc = await getDocument<LabType>('labTypes', labDoc.labTypeId).catch(() => null)
        setLabTypeName(typeDoc?.name ?? null)
      } else {
        setLabTypeName(null)
      }
      setBooking(
        bookings.find(
          (b) =>
            b.labId === user.enrolledLabId && b.paymentStatus === 'confirmed'
        ) ?? null
      )
      setAttendance(records.filter((r) => r.labId === user.enrolledLabId))
      setMentorInfo(mentorRes)
      setZoomState(zoomRes)
      setFeedbackState(feedbackRes)
      setFeedbackRating(feedbackRes?.currentSubmission?.rating ?? 0)
      setFeedbackComment(feedbackRes?.currentSubmission?.comment ?? '')
      setFeedbackError('')
      if (zoomRes && typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem(`ll_seen_zoom_${firebaseUser.uid}`)
          const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {}
          setSeenZoomVersions(parsed && typeof parsed === 'object' ? parsed : {})
        } catch {
          setSeenZoomVersions({})
        }
      }
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [user, firebaseUser])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

  function markZoomLinksSeen(linksToMark: StudentZoomLinkItem[]) {
    if (!firebaseUser) return
    const next: Record<string, number> = { ...seenZoomVersions }
    for (const link of linksToMark) {
      next[link.id] = Math.max(next[link.id] ?? 0, link.version)
    }
    setSeenZoomVersions(next)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          `ll_seen_zoom_${firebaseUser.uid}`,
          JSON.stringify(next)
        )
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  async function handleMeetMentor() {
    if (!mentorInfo?.mentor || !mentorInfo.canContact || contactBusy) return
    setContactBusy(true)
    setContactSuccess('')
    try {
      const res = await apiFetch<{
        success: boolean
        lastSentAtMillis: number
        nextAllowedAtMillis: number
      }>('/api/student/meet-mentor', { method: 'POST' })
      setMentorInfo((prev) =>
        prev
          ? {
              ...prev,
              canContact: false,
              lastSentAtMillis: res.lastSentAtMillis,
              nextAllowedAtMillis: res.nextAllowedAtMillis,
            }
          : prev
      )
      const msg = `Your details were emailed to ${mentorInfo.mentor.name}! They can now contact you on WhatsApp.`
      setContactSuccess(msg)
      toast.success(msg)
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not send your contact request. Please try again.'
      toast.error(msg)
    } finally {
      setContactBusy(false)
    }
  }

  async function handleFeedbackSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!feedbackState?.canSubmit || feedbackBusy) return
    setFeedbackError('')

    const maxLen = feedbackState.maxCommentLength ?? 1000
    const trimmed = feedbackComment.trim()
    if (feedbackRating < 1 || feedbackRating > 5) {
      setFeedbackError('Select a star rating from 1 to 5.')
      return
    }
    if (!trimmed) {
      setFeedbackError('Write a comment about your experience.')
      return
    }
    if (trimmed.length > maxLen) {
      setFeedbackError(`Comment must be ${maxLen} characters or fewer.`)
      return
    }

    setFeedbackBusy(true)
    try {
      const res = await apiFetch<{
        success: boolean
        submission: StudentFeedbackSubmissionItem
      }>('/api/student/feedback', {
        method: 'PUT',
        body: JSON.stringify({
          rating: feedbackRating,
          comment: trimmed,
        }),
      })
      setFeedbackState((prev) =>
        prev ? { ...prev, currentSubmission: res.submission } : prev
      )
      setFeedbackComment(res.submission.comment)
      toast.success(
        feedbackState.currentSubmission
          ? 'Mentor feedback updated!'
          : 'Thank you! Your mentor feedback has been saved.'
      )
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not save your feedback. Please try again.'
      setFeedbackError(msg)
      toast.error(msg)
    } finally {
      setFeedbackBusy(false)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState onRetry={loadData} />
      </div>
    )
  }

  if (loading || !user) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <Skeleton className="h-8 w-2/3 max-w-sm" />
        <div className="mt-4">
          <CardGridSkeleton
            count={3}
            cardClassName="h-20"
            gridClassName="grid-cols-1 sm:grid-cols-3"
          />
        </div>
        <Skeleton className="mt-8 h-72" />
        <Skeleton className="mt-8 h-48" />
      </div>
    )
  }

  if (!lab) {
    return (
      <div className="px-4 py-10 sm:px-8">
        <Card className="max-w-md text-center">
          <p className="text-4xl">🔬</p>
          <p className="mt-3 font-semibold text-deep-blue">
            No lab enrolment found
          </p>
          <p className="mt-1 text-sm text-gray-500">
            Contact us via WhatsApp if you think this is a mistake.
          </p>
        </Card>
      </div>
    )
  }

  const weekCompleted = lab?.weekCompleted ?? 0
  const today = new Date()
  const isLabFinished =
    lab?.status === 'completed' ||
    (lab?.weekCompleted ?? 0) >= Math.ceil((lab?.totalSessions ?? 16) / 2)

  function sessionStatus(session: number): SessionStatus {
    if (lab?.status === 'completed') return 'completed'
    const record = attendance.find((a) => a.sessionNumber === session)
    if (record) return record.present ? 'completed' : 'missed'
    if (Math.ceil(session / 2) <= weekCompleted) return 'completed'
    if (isSameDay(sessionDate(lab!, session), today)) return 'today'
    return 'upcoming'
  }

  const sessions = Array.from({ length: lab?.totalSessions ?? 16 }, (_, i) => i + 1)
  const completedCount = isLabFinished
    ? (lab?.totalSessions ?? 16)
    : sessions.filter((s) => ['completed', 'missed'].includes(sessionStatus(s))).length

  // Next session = first one that isn't done yet
  const nextSession = isLabFinished
    ? null
    : sessions.find(
        (s) => !['completed', 'missed'].includes(sessionStatus(s))
      )

  const modulesCompleted = lab.modulesCompleted ?? []

  return (
    <div className="px-4 py-8 sm:px-8">
      {/* Welcome */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <h1 className="text-2xl font-bold text-deep-blue">
          Welcome back to the Lab, {user.firstName}! 🔬
        </h1>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-xs text-gray-500">Your Lab</p>
            <p className="mt-1 font-bold text-deep-blue">{lab.name}</p>
            {labTypeName && (
              <p className="mt-0.5 text-xs font-medium text-electric-blue">
                🏷️ {labTypeName}
              </p>
            )}
          </Card>
          <Card className="p-4">
            <p className="text-xs text-gray-500">Your Desk</p>
            <p className="mt-1 font-bold text-electric-blue">
              💺 Desk {booking?.seatNumber ?? '—'}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-gray-500">Next Session</p>
            <p className="mt-1 font-bold text-deep-blue">
              {nextSession
                ? `${formatDate(sessionDate(lab, nextSession))}`
                : 'Lab completed! 🎉'}
            </p>
            {nextSession && (
              <p className="text-xs text-gray-400">{lab.schedule}</p>
            )}
          </Card>
        </div>
      </motion.div>

      {/* Course Completion Banner */}
      {(isLabFinished || completedCount >= lab.totalSessions) && (
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="mt-6 rounded-lab border-2 border-green-300 bg-green-50/90 p-5 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-2xl">
                🎓
              </span>
              <div>
                <h3 className="font-bold text-deep-blue text-lg">
                  Congratulations, {user.firstName}! Course Completed!
                </h3>
                <p className="text-sm text-gray-600">
                  You have successfully completed all 16 sessions of the curriculum. Your Certificate of Completion is ready.
                </p>
              </div>
            </div>
            <Link href="/certificate" className="shrink-0 w-full sm:w-auto">
              <Button className="w-full sm:w-auto bg-green-600 hover:bg-green-700 text-white font-semibold shadow-sm">
                View Certificate 🏅
              </Button>
            </Link>
          </div>
        </motion.div>
      )}

      {/* Meet Your Mentor */}
      <Card className="mt-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border-2 border-blue-light bg-blue-light">
              {mentorInfo?.mentor?.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={mentorInfo.mentor.photoUrl}
                  alt={mentorInfo.mentor.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-3xl">
                  🧑‍🏫
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-electric-blue">
                Your Lab Mentor
              </p>
              {mentorInfo?.mentor ? (
                <>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-deep-blue">
                      {mentorInfo.mentor.name}
                    </h2>
                    {mentorInfo.mentor.isFounder && (
                      <Badge variant="info">Founder</Badge>
                    )}
                  </div>
                  {mentorInfo.mentor.experience && (
                    <p className="mt-1 text-sm text-gray-600">
                      {mentorInfo.mentor.experience}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 font-semibold text-gray-500">
                  Mentor not assigned yet
                </p>
              )}
            </div>
          </div>

          <div className="shrink-0">
            <Button
              onClick={handleMeetMentor}
              loading={contactBusy}
              disabled={!mentorInfo?.mentor || !mentorInfo.canContact}
            >
              {!mentorInfo?.mentor
                ? 'Meet Your Mentor'
                : mentorInfo.canContact
                  ? 'Meet Your Mentor 👋'
                  : 'Details Sent ✓'}
            </Button>
          </div>
        </div>

        {contactSuccess && (
          <p className="mt-4 rounded-lab bg-green-50 px-4 py-3 text-sm text-green-700">
            ✅ {contactSuccess}
          </p>
        )}

        {!contactSuccess && mentorInfo?.mentor && !mentorInfo.canContact && mentorInfo.nextAllowedAtMillis && (
          <p className="mt-4 rounded-lab bg-blue-light/60 px-4 py-2.5 text-xs text-deep-blue">
            📧 You have already shared your contact details with{' '}
            <strong>{mentorInfo.mentor.name}</strong>. You can send another intro
            after{' '}
            <strong>
              {new Date(mentorInfo.nextAllowedAtMillis).toLocaleString('en-GB', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </strong>
            .
          </p>
        )}
      </Card>

      {/* Class Zoom Links */}
      {zoomState && zoomState.links.length > 0 && (() => {
        const unseenLinks = zoomState.links.filter(
          (link) => (seenZoomVersions[link.id] ?? 0) < link.version
        )
        return (
          <Card className="mb-8 border-electric-blue/25">
            {unseenLinks.length > 0 && (
              <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lab border border-electric-blue/30 bg-blue-light/60 px-4 py-3 text-sm text-deep-blue">
                <p>
                  🔔{' '}
                  <strong>
                    {unseenLinks.length} new or updated Zoom{' '}
                    {unseenLinks.length === 1 ? 'link' : 'links'}
                  </strong>{' '}
                  for your upcoming class sessions.
                </p>
                <button
                  type="button"
                  onClick={() => markZoomLinksSeen(unseenLinks)}
                  className="self-start sm:self-auto text-xs font-semibold text-electric-blue hover:underline"
                >
                  Mark as seen
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-lg font-bold text-deep-blue">
                  Class Zoom Links
                </h2>
                <p className="text-xs text-deep-blue/60">
                  Today &amp; upcoming live session links (Sri Lanka time)
                </p>
              </div>
              <Badge variant="info">
                {zoomState.links.length}{' '}
                {zoomState.links.length === 1 ? 'Session' : 'Sessions'}
              </Badge>
            </div>

            <div className="space-y-3">
              {zoomState.links.map((link) => {
                const prevSeen = seenZoomVersions[link.id] ?? 0
                const isNew = prevSeen === 0
                const isUpdated = prevSeen > 0 && prevSeen < link.version
                const isToday = link.sessionDate === zoomState.todayYmd
                return (
                  <div
                    key={link.id}
                    className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lab border px-4 py-3 ${
                      isToday
                        ? 'border-electric-blue/40 bg-blue-light/30'
                        : 'border-deep-blue/10 bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-deep-blue">
                          {link.sessionNumber
                            ? `Session ${link.sessionNumber}`
                            : 'Class Session'}{' '}
                          — {link.sessionDate}
                        </span>
                        {isToday && <Badge variant="info">Today</Badge>}
                        {isNew && <Badge variant="success">New</Badge>}
                        {isUpdated && <Badge variant="warning">Updated</Badge>}
                      </div>
                      {link.note && (
                        <p className="text-xs text-deep-blue/70">{link.note}</p>
                      )}
                      <p className="text-[11px] text-deep-blue/50">
                        Updated by {link.updatedByName}
                      </p>
                    </div>
                    <a
                      href={link.zoomUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => markZoomLinksSeen([link])}
                      className="shrink-0"
                    >
                      <Button size="sm" variant="primary" className="w-full sm:w-auto">
                        📹 Join Zoom
                      </Button>
                    </a>
                  </div>
                )
              })}
            </div>
          </Card>
        )
      })()}

      {/* Experiment progress tracker */}
      <Card className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-deep-blue">
            🧪 Experiment Progress — Day 1 to {lab.totalSessions}
          </h2>
          <p className="text-sm font-semibold text-electric-blue">
            {completedCount} / {lab.totalSessions} sessions
          </p>
        </div>

        {/* Fill bar */}
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-blue-light">
          <motion.div
            initial={{ width: 0 }}
            animate={{
              width: `${(completedCount / lab.totalSessions) * 100}%`,
            }}
            transition={{ duration: 1, ease: 'easeOut' }}
            className="h-full rounded-full bg-gradient-to-r from-electric-blue to-green-400"
          />
        </div>

        {/* Session bubbles */}
        <motion.div
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.04 }}
          className="mt-6 grid grid-cols-4 gap-3 sm:grid-cols-8"
        >
          {sessions.map((session) => {
            const status = sessionStatus(session)
            return (
              <motion.div
                key={session}
                variants={{
                  hidden: { opacity: 0, scale: 0.6 },
                  visible: { opacity: 1, scale: 1, transition: { duration: 0.3 } },
                }}
                className="flex flex-col items-center gap-1"
              >
                {status === 'today' ? (
                  <motion.span
                    animate={{ scale: [1, 1.12, 1] }}
                    transition={{ duration: 1.2, repeat: Infinity }}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-electric-blue text-sm font-bold text-lab-white ring-4 ring-electric-blue/30"
                  >
                    {session}
                  </motion.span>
                ) : (
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold ${
                      status === 'completed'
                        ? 'bg-green-500 text-lab-white'
                        : status === 'missed'
                          ? 'bg-seat-reserved/80 text-lab-white'
                          : 'bg-blue-light text-gray-400'
                    }`}
                  >
                    {status === 'completed' ? '✓' : status === 'missed' ? '✗' : session}
                  </span>
                )}
                <span className="text-[10px] text-gray-400">
                  {sessionDate(lab, session).toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                  })}
                </span>
              </motion.div>
            )
          })}
        </motion.div>

        <div className="mt-4 flex flex-wrap gap-4 text-xs text-gray-500">
          <span>🟢 Completed</span>
          <span>🔴 Missed</span>
          <span>🔵 Today</span>
          <span>⚪ Upcoming</span>
        </div>
      </Card>

      {/* Module completion */}
      <Card className="mt-8">
        <h2 className="font-bold text-deep-blue">🧬 Module Completion</h2>
        <p className="mt-1 text-sm text-gray-500">
          {isLabFinished
            ? `All ${COURSE_MODULES.length} course modules completed!`
            : `${modulesCompleted.length} of ${COURSE_MODULES.length} modules covered in your lab so far.`}
        </p>
        <motion.div
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.05 }}
          className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          {COURSE_MODULES.map((module) => {
            const done = isLabFinished || modulesCompleted.includes(module)
            return (
              <motion.div
                key={module}
                variants={{
                  hidden: { opacity: 0, y: 12 },
                  visible: { opacity: 1, y: 0, transition: { duration: 0.3 } },
                }}
                className={`rounded-lab border p-3 text-center text-sm font-medium ${
                  done
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-blue-light bg-lab-white text-gray-400'
                }`}
              >
                {done ? '✅' : '🧪'} {module}
              </motion.div>
            )
          })}
        </motion.div>
      </Card>

      {/* Mentor Feedback */}
      {feedbackState && (
        <Card className="mt-8 border-electric-blue/20">
          <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-lg font-bold text-deep-blue">
                ⭐ Mentor Feedback
              </h2>
              {feedbackState.currentMentor ? (
                <p className="text-xs text-deep-blue/70">
                  Feedback for{' '}
                  <strong>{feedbackState.currentMentor.name}</strong>
                  {feedbackState.currentMentor.isFounder ? ' (Founder)' : ''}
                  {!feedbackState.currentMentor.active ? ' (Inactive)' : ''} ·{' '}
                  One submission per mentor per lab
                </p>
              ) : (
                <p className="text-xs text-gray-500">
                  Mentor not assigned yet
                </p>
              )}
            </div>
            {feedbackState.currentSubmission && (
              <Badge variant="success">Submitted</Badge>
            )}
          </div>

          {!feedbackState.currentMentor ? (
            <p className="rounded-lab bg-blue-light/40 px-4 py-3 text-sm text-deep-blue/70">
              Mentor not assigned yet. You will be able to submit feedback once
              a mentor is assigned to your lab.
            </p>
          ) : (
            <form onSubmit={handleFeedbackSubmit} className="space-y-4">
              {!feedbackState.canSubmit && feedbackState.blockedReason && (
                <p className="rounded-lab bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
                  🔒 {feedbackState.blockedReason}
                </p>
              )}

              <div>
                <span className="block text-sm font-medium text-deep-blue mb-1.5">
                  Star Rating (1–5) *
                </span>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= feedbackRating
                    return (
                      <button
                        key={star}
                        type="button"
                        disabled={!feedbackState.canSubmit || feedbackBusy}
                        aria-label={`Rate ${star} ${star === 1 ? 'star' : 'stars'}`}
                        onClick={() => {
                          setFeedbackRating(star)
                          setFeedbackError('')
                        }}
                        className={`text-2xl leading-none transition-transform hover:scale-110 disabled:cursor-not-allowed disabled:opacity-60 ${
                          active ? 'text-amber-400' : 'text-gray-300'
                        }`}
                      >
                        ★
                      </button>
                    )
                  })}
                  {feedbackRating > 0 && (
                    <span className="ml-2 text-xs font-semibold text-deep-blue">
                      {feedbackRating} / 5
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="mentor-feedback-comment"
                    className="text-sm font-medium text-deep-blue"
                  >
                    Your Comment *
                  </label>
                  <span className="text-xs text-gray-500">
                    {feedbackComment.trim().length} /{' '}
                    {feedbackState.maxCommentLength}
                  </span>
                </div>
                <textarea
                  id="mentor-feedback-comment"
                  rows={3}
                  maxLength={feedbackState.maxCommentLength}
                  disabled={!feedbackState.canSubmit || feedbackBusy}
                  value={feedbackComment}
                  onChange={(e) => {
                    setFeedbackComment(e.target.value)
                    setFeedbackError('')
                  }}
                  placeholder={`Share honest feedback for ${feedbackState.currentMentor.name}…`}
                  className="w-full rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-sm text-deep-blue placeholder:text-gray-400 outline-none focus:border-deep-blue disabled:bg-gray-50 disabled:text-gray-600"
                />
              </div>

              {feedbackError && (
                <p className="text-sm text-seat-reserved">{feedbackError}</p>
              )}

              {feedbackState.canSubmit && (
                <Button type="submit" loading={feedbackBusy}>
                  {feedbackState.currentSubmission
                    ? 'Update Feedback'
                    : 'Submit Feedback'}
                </Button>
              )}
            </form>
          )}

          {feedbackState.previousSubmissions.length > 0 && (
            <div className="mt-6 border-t border-blue-light pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">
                Earlier Feedback Submitted for Previous Mentor(s) on This Lab
              </p>
              <div className="space-y-3">
                {feedbackState.previousSubmissions.map((prev) => (
                  <div
                    key={prev.id}
                    className="rounded-lab border border-blue-light bg-blue-light/20 px-4 py-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-deep-blue">
                        Mentor: {prev.mentorName}
                      </span>
                      <span className="text-amber-500 font-bold">
                        {'★'.repeat(prev.rating)}
                        {'☆'.repeat(5 - prev.rating)} ({prev.rating}/5)
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-gray-700">
                      {prev.comment}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
