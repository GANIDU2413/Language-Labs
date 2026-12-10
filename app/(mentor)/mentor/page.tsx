'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { apiFetch } from '@/lib/apiClient'
import { useAuth } from '@/hooks/useAuth'
import { toast } from '@/hooks/useToast'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import { CardGridSkeleton } from '@/components/ui/Skeleton'

export interface MentorSessionItem {
  labId: string
  labName: string
  labTypeName: string | null
  schedule: string
  sessionNumber: number
  weekNumber: number
  dateYmd: string
  startAtMillis: number
  endAtMillis: number
  status: string
  lateMinutes: number
  checkInAtMillis: number | null
  checkOutAtMillis: number | null
  canCheckIn: boolean
  checkInBlockedReason: string | null
  canCheckOut: boolean
  isSubstitute: boolean
  zoomUrl: string | null
  zoomNote: string | null
}

export interface MentorLabDetail {
  id: string
  name: string
  status: string
  labTypeId: string | null
  labTypeName: string | null
  schedule: string
  needsScheduleReview: boolean
  startDateMillis: number
  totalSessions: number
  currentWeek: number
  weekCompleted: number
  modulesCompleted: string[]
  students: {
    studentId: string
    studentName: string
    studentEmail: string
    seatNumber: number
  }[]
  resources: {
    id: string
    title: string
    type: string
    unlockWeek: number
  }[]
  sessions: MentorSessionItem[]
}

export interface MentorDashboardPayload {
  todayYmd: string
  weekStartYmd: string
  weekEndYmd: string
  todayNotices: MentorSessionItem[]
  thisWeekSessions: MentorSessionItem[]
  myLabs: MentorLabDetail[]
  substituteSessions: MentorSessionItem[]
  checkInHistory: MentorSessionItem[]
}

function formatColomboTime(millis: number): string {
  return new Date(millis).toLocaleTimeString('en-US', {
    timeZone: 'Asia/Colombo',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatColomboDate(ymd: string): string {
  return new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Colombo',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}

function statusBadge(session: MentorSessionItem) {
  switch (session.status) {
    case 'on_time':
      return <Badge variant="success">✓ On time</Badge>
    case 'late':
      return (
        <Badge variant="warning">
          ⏰ Late ({session.lateMinutes} min)
        </Badge>
      )
    case 'absent':
      return <Badge variant="danger">✗ Absent</Badge>
    case 'on_leave':
      return <Badge variant="info">🏖️ On leave</Badge>
    case 'substituted':
      return <Badge variant="info">🔄 Substituted</Badge>
    case 'not_held':
      return <Badge variant="danger">🚫 Not held</Badge>
    case 'open':
      return <Badge variant="success">🟢 Check-in open</Badge>
    default:
      return <Badge variant="info">Upcoming</Badge>
  }
}

export default function MentorDashboardPage() {
  const { user, isAdmin } = useAuth()
  const [data, setData] = useState<MentorDashboardPayload | null>(null)
  const [fetchError, setFetchError] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch<MentorDashboardPayload>('/api/mentor/dashboard')
      setFetchError('')
      setData(res)
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Failed to load mentor dashboard.'
      )
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadDashboard())
  }, [loadDashboard])

  async function handleCheck(
    session: MentorSessionItem,
    action: 'check_in' | 'check_out'
  ) {
    const key = `${session.labId}_${session.dateYmd}_${action}`
    setBusyKey(key)
    try {
      const res = await apiFetch<{
        status?: string
        lateMinutes?: number
      }>('/api/mentor/check-in', {
        method: 'POST',
        body: JSON.stringify({
          labId: session.labId,
          sessionDate: session.dateYmd,
          action,
        }),
      })
      if (action === 'check_in') {
        toast.success(
          res.status === 'late'
            ? `Checked in (${res.lateMinutes} min late).`
            : 'Checked in on time!'
        )
      } else {
        toast.success('Checked out cleanly.')
      }
      await loadDashboard()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Action failed. Please try again.'
      )
    } finally {
      setBusyKey(null)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState message={fetchError} onRetry={loadDashboard} />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <CardGridSkeleton count={4} cardClassName="h-32" />
      </div>
    )
  }

  const needsReviewLabs = data.myLabs.filter((l) => l.needsScheduleReview)

  return (
    <div className="px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-deep-blue">
            Mentor Control Panel 🧑‍🏫
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Welcome back, {user?.firstName ?? 'Mentor'}. Today is{' '}
            {formatColomboDate(data.todayYmd)} (Asia/Colombo).
          </p>
        </div>
        {isAdmin && (
          <Link href="/admin">
            <Button variant="secondary" size="sm">
              🏛️ Founder Admin Panel
            </Button>
          </Link>
        )}
      </div>

      {needsReviewLabs.length > 0 && (
        <div className="mt-6 rounded-lab border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-bold">⚠️ Schedule needs review</p>
          <p className="mt-1 text-xs">
            {needsReviewLabs.map((l) => l.name).join(', ')} — legacy schedule could
            not be parsed. Check-in is disabled until fixed by the Founder.
          </p>
        </div>
      )}

      {/* Notices: Today's Lab Sessions */}
      <section className="mt-8">
        <h2 className="text-lg font-bold text-deep-blue">
          🔔 Notices — Today&apos;s Lab Sessions
        </h2>
        {data.todayNotices.length === 0 ? (
          <Card className="mt-3">
            <p className="text-sm text-gray-500">
              No lab sessions scheduled for today.
            </p>
          </Card>
        ) : (
          <div className="mt-3 flex flex-col gap-4">
            {data.todayNotices.map((s) => {
              const checkInBusy = busyKey === `${s.labId}_${s.dateYmd}_check_in`
              const checkOutBusy = busyKey === `${s.labId}_${s.dateYmd}_check_out`
              return (
                <Card
                  key={`${s.labId}_${s.dateYmd}`}
                  className="border-2 border-electric-blue/30"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg font-bold text-deep-blue">
                          {s.labName}
                        </h3>
                        {s.labTypeName && (
                          <Badge variant="info">🏷️ {s.labTypeName}</Badge>
                        )}
                        {s.isSubstitute && (
                          <Badge variant="warning">🔄 Substitute</Badge>
                        )}
                        {statusBadge(s)}
                      </div>
                      <p className="mt-1 text-sm text-gray-600">
                        Session {s.sessionNumber} (Week {s.weekNumber}) · 🕕{' '}
                        {formatColomboTime(s.startAtMillis)} –{' '}
                        {formatColomboTime(s.endAtMillis)}
                      </p>
                      {s.checkInAtMillis && (
                        <p className="mt-1 text-xs text-gray-500">
                          Checked in at {formatColomboTime(s.checkInAtMillis)}
                          {s.checkOutAtMillis
                            ? ` · Checked out at ${formatColomboTime(s.checkOutAtMillis)}`
                            : ''}
                        </p>
                      )}
                      {s.checkInBlockedReason && (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          ℹ️ {s.checkInBlockedReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {s.zoomUrl && (
                        <a
                          href={s.zoomUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Button size="sm" variant="secondary">
                            📹 Join Zoom
                          </Button>
                        </a>
                      )}
                      {s.canCheckIn && (
                        <Button
                          size="sm"
                          loading={checkInBusy}
                          onClick={() => handleCheck(s, 'check_in')}
                        >
                          ✓ Check In
                        </Button>
                      )}
                      {s.canCheckOut && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={checkOutBusy}
                          onClick={() => handleCheck(s, 'check_out')}
                        >
                          Check Out
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      </section>

      {/* This Week */}
      <section className="mt-10">
        <h2 className="text-lg font-bold text-deep-blue">
          📅 This Week ({formatColomboDate(data.weekStartYmd)} –{' '}
          {formatColomboDate(data.weekEndYmd)})
        </h2>
        {data.thisWeekSessions.length === 0 ? (
          <Card className="mt-3">
            <p className="text-sm text-gray-500">
              No sessions scheduled for this week.
            </p>
          </Card>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            {data.thisWeekSessions.map((s) => (
              <Card key={`${s.labId}_${s.dateYmd}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-deep-blue">{s.labName}</p>
                    <p className="text-xs text-gray-500">
                      {formatColomboDate(s.dateYmd)} · Session {s.sessionNumber}{' '}
                      (Week {s.weekNumber})
                    </p>
                    <p className="mt-1 text-sm text-gray-600">
                      🕕 {formatColomboTime(s.startAtMillis)} –{' '}
                      {formatColomboTime(s.endAtMillis)}
                    </p>
                  </div>
                  {statusBadge(s)}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.zoomUrl ? (
                    <a
                      href={s.zoomUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-electric-blue hover:underline"
                    >
                      📹 Zoom link set
                    </a>
                  ) : (
                    <Link
                      href={`/mentor/zoom-links?lab=${s.labId}`}
                      className="text-xs font-semibold text-amber-700 hover:underline"
                    >
                      + Add Zoom link
                    </Link>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* My Labs Quick Overview */}
      <section className="mt-10">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-deep-blue">🧪 My Labs</h2>
          <Link
            href="/mentor/labs"
            className="text-sm font-semibold text-electric-blue hover:underline"
          >
            View full lab details →
          </Link>
        </div>

        {data.myLabs.length === 0 ? (
          <Card className="mt-3">
            <p className="text-sm text-gray-500">
              No labs are assigned to you yet.
            </p>
          </Card>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            {data.myLabs.map((lab) => (
              <Card key={lab.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-deep-blue">{lab.name}</h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {lab.labTypeName && (
                        <Badge variant="info">🏷️ {lab.labTypeName}</Badge>
                      )}
                      {lab.needsScheduleReview && (
                        <Badge variant="warning">⚠️ Schedule needs review</Badge>
                      )}
                    </div>
                  </div>
                  <Badge
                    variant={
                      lab.status === 'ongoing'
                        ? 'success'
                        : lab.status === 'completed'
                          ? 'warning'
                          : 'info'
                    }
                  >
                    {lab.status}
                  </Badge>
                </div>
                <p className="mt-2 text-sm text-gray-600">🕕 {lab.schedule}</p>
                <p className="mt-1 text-xs text-gray-500">
                  👥 {lab.students.length} enrolled student(s) · Week{' '}
                  {lab.currentWeek} · {lab.resources.length} approved resource(s)
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link href={`/mentor/attendance?lab=${lab.id}`}>
                    <Button size="sm" variant="secondary">
                      📋 Attendance
                    </Button>
                  </Link>
                  <Link href={`/mentor/zoom-links?lab=${lab.id}`}>
                    <Button size="sm" variant="secondary">
                      📹 Zoom Links
                    </Button>
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
