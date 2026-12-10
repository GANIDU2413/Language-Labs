'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'

interface AdminFeedbackEntry {
  id: string
  labId: string
  labName: string
  studentId: string
  studentName: string
  mentorId: string
  mentorName: string
  mentorActive: boolean
  mentorIsFounder: boolean
  rating: number
  comment: string
  hiddenByAdmin: boolean
  hiddenReason: string | null
  hiddenAtMillis: number | null
  createdAtMillis: number
  updatedAtMillis: number
}

interface MentorAverageSummary {
  mentorId: string
  mentorName: string
  isFounder: boolean
  active: boolean
  visibleCount: number
  hiddenCount: number
  averageRating: number | null
}

interface AdminFeedbackResponse {
  entries: AdminFeedbackEntry[]
  mentorAverages: MentorAverageSummary[]
  mentors: {
    uid: string
    name: string
    isFounder: boolean
    active: boolean
  }[]
  labs: { id: string; name: string; status: string }[]
}

export default function AdminFeedbackPage() {
  const [data, setData] = useState<AdminFeedbackResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const [mentorId, setMentorId] = useState('')
  const [labId, setLabId] = useState('')
  const [hiddenFilter, setHiddenFilter] = useState<'all' | 'visible' | 'hidden'>('all')

  const [hiding, setHiding] = useState<AdminFeedbackEntry | null>(null)
  const [hiddenReason, setHiddenReason] = useState('')
  const [hideError, setHideError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    try {
      setFetchError(false)
      const params = new URLSearchParams()
      if (mentorId) params.set('mentorId', mentorId)
      if (labId) params.set('labId', labId)
      if (hiddenFilter !== 'all') params.set('hiddenFilter', hiddenFilter)
      const qs = params.toString()
      const res = await apiFetch<AdminFeedbackResponse>(
        `/api/admin/feedback${qs ? `?${qs}` : ''}`
      )
      setData(res)
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [mentorId, labId, hiddenFilter])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

  async function confirmHide() {
    if (!hiding) return
    const trimmed = hiddenReason.trim()
    if (trimmed.length < 3) {
      setHideError('Provide a reason (at least 3 characters) to hide feedback.')
      return
    }
    setBusyId(hiding.id)
    setHideError('')
    try {
      await apiFetch('/api/admin/feedback', {
        method: 'PATCH',
        body: JSON.stringify({
          feedbackId: hiding.id,
          action: 'hide',
          hiddenReason: trimmed,
        }),
      })
      toast.success('Feedback hidden from mentor view and averages.')
      setHiding(null)
      setHiddenReason('')
      await loadData()
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not hide feedback.'
      setHideError(msg)
      toast.error(msg)
    } finally {
      setBusyId(null)
    }
  }

  async function handleUnhide(entry: AdminFeedbackEntry) {
    setBusyId(entry.id)
    try {
      await apiFetch('/api/admin/feedback', {
        method: 'PATCH',
        body: JSON.stringify({
          feedbackId: entry.id,
          action: 'unhide',
        }),
      })
      toast.success('Feedback restored to mentor view and averages.')
      await loadData()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not unhide feedback.'
      )
    } finally {
      setBusyId(null)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState onRetry={loadData} />
      </div>
    )
  }

  if (loading || !data) {
    return (
      <div className="flex justify-center px-4 py-20 sm:px-8">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  const inputClass =
    'rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-sm text-deep-blue outline-none focus:border-deep-blue'

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">
        Mentor Feedback ⭐
      </h1>
      <p className="mt-1 text-sm text-gray-500">
        Inspect student feedback with student names, view average ratings per
        mentor, and hide inappropriate submissions.
      </p>

      {/* Filters */}
      <Card className="mt-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">Mentor</label>
            <select
              value={mentorId}
              onChange={(e) => setMentorId(e.target.value)}
              className={inputClass}
            >
              <option value="">All Mentors &amp; Founder</option>
              {data.mentors.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.name}
                  {m.isFounder ? ' (Founder)' : ''}
                  {!m.active ? ' (Inactive)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">Lab</label>
            <select
              value={labId}
              onChange={(e) => setLabId(e.target.value)}
              className={inputClass}
            >
              <option value="">All Labs</option>
              {data.labs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">
              Moderation Status
            </label>
            <select
              value={hiddenFilter}
              onChange={(e) =>
                setHiddenFilter(e.target.value as 'all' | 'visible' | 'hidden')
              }
              className={inputClass}
            >
              <option value="all">All Feedback</option>
              <option value="visible">Visible Only</option>
              <option value="hidden">Hidden Only</option>
            </select>
          </div>

          <div className="flex items-end">
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => {
                setMentorId('')
                setLabId('')
                setHiddenFilter('all')
              }}
            >
              Reset Filters
            </Button>
          </div>
        </div>
      </Card>

      {/* Average Rating per Mentor */}
      <h2 className="mt-8 text-lg font-bold text-deep-blue">
        Average Rating per Mentor
      </h2>
      {data.mentorAverages.length === 0 ? (
        <p className="mt-2 text-sm text-gray-400">
          No feedback recorded yet for any mentor.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.mentorAverages.map((m) => (
            <Card key={m.mentorId}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-deep-blue">
                    {m.mentorName}
                    {m.isFounder && (
                      <span className="ml-1.5 text-xs text-electric-blue">
                        (Founder)
                      </span>
                    )}
                    {!m.active && (
                      <span className="ml-1.5 text-xs text-seat-reserved">
                        (Inactive)
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {m.visibleCount} visible
                    {m.hiddenCount > 0 ? ` · ${m.hiddenCount} hidden` : ''}
                  </p>
                </div>
                {m.averageRating !== null ? (
                  <Badge variant="success">
                    ★ {m.averageRating.toFixed(1)} / 5
                  </Badge>
                ) : (
                  <Badge variant="info">No visible ratings</Badge>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Feedback List */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        All Submissions ({data.entries.length})
      </h2>
      {data.entries.length === 0 ? (
        <p className="mt-3 text-sm text-gray-400">
          No feedback matches the current filters.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {data.entries.map((entry) => (
            <Card
              key={entry.id}
              className={
                entry.hiddenByAdmin ? 'border-red-200 bg-red-50/40' : undefined
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-deep-blue">
                      {entry.studentName}
                    </span>
                    <span className="text-xs text-gray-400">→</span>
                    <span className="font-semibold text-electric-blue">
                      {entry.mentorName}
                      {entry.mentorIsFounder ? ' (Founder)' : ''}
                      {!entry.mentorActive ? ' (Inactive)' : ''}
                    </span>
                    <Badge variant="info">{entry.labName}</Badge>
                    <span className="text-sm font-bold text-amber-500">
                      {'★'.repeat(entry.rating)}
                      {'☆'.repeat(5 - entry.rating)} ({entry.rating}/5)
                    </span>
                    {entry.hiddenByAdmin && (
                      <Badge variant="danger">Hidden from Mentor</Badge>
                    )}
                  </div>
                  <p className="text-xs text-gray-500">
                    {entry.updatedAtMillis
                      ? new Date(entry.updatedAtMillis).toLocaleString('en-GB', {
                          timeZone: 'Asia/Colombo',
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—'}
                  </p>
                </div>

                {entry.hiddenByAdmin ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busyId === entry.id}
                    onClick={() => handleUnhide(entry)}
                  >
                    Unhide
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busyId === entry.id}
                    onClick={() => {
                      setHiding(entry)
                      setHiddenReason('')
                      setHideError('')
                    }}
                  >
                    Hide
                  </Button>
                )}
              </div>

              <p className="mt-3 whitespace-pre-wrap text-sm text-deep-blue">
                {entry.comment}
              </p>

              {entry.hiddenByAdmin && entry.hiddenReason && (
                <p className="mt-2 rounded bg-red-100/70 px-3 py-1.5 text-xs text-seat-reserved">
                  Hidden reason: {entry.hiddenReason}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* Hide Feedback Modal */}
      {hiding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md">
            <h3 className="text-lg font-bold text-deep-blue">
              Hide Inappropriate Feedback
            </h3>
            <p className="mt-1 text-xs text-gray-500">
              Submitted by {hiding.studentName} for {hiding.mentorName}. Hidden
              entries are excluded from the mentor&apos;s view and rating
              averages.
            </p>
            <textarea
              rows={3}
              value={hiddenReason}
              onChange={(e) => {
                setHiddenReason(e.target.value)
                setHideError('')
              }}
              placeholder="Reason for hiding this feedback (required)…"
              className="mt-4 w-full rounded-lab border border-gray-300 bg-lab-white px-3.5 py-2.5 text-sm text-deep-blue outline-none focus:border-deep-blue"
            />
            {hideError && (
              <p className="mt-2 text-xs text-seat-reserved">{hideError}</p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button
                variant="ghost"
                onClick={() => {
                  setHiding(null)
                  setHiddenReason('')
                  setHideError('')
                }}
                disabled={busyId === hiding.id}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={busyId === hiding.id}
                onClick={confirmHide}
              >
                Confirm Hide
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
