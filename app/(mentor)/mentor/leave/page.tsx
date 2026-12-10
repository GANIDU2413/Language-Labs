'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { LeaveAffectedSessionSummary, LeaveStatus, LeaveType } from '@/types'

interface SubstituteCandidateOption {
  uid: string
  name: string
  isFounder: boolean
  available: boolean
  reason?: string
}

interface PreviewSessionItem {
  labId: string
  labName: string
  sessionNumber: number
  sessionDate: string
  startTimeLabel: string
}

interface MentorLeaveRequestItem {
  id: string
  mentorId: string
  mentorName: string
  isFounderLeave: boolean
  startDate: string
  endDate: string
  leaveType: LeaveType
  reason: string
  status: LeaveStatus
  affectedSessions: LeaveAffectedSessionSummary[]
  rejectionReason: string | null
  reviewedByName: string | null
  createdAtMillis: number
}

interface MentorLeaveResponse {
  isAdmin: boolean
  requests: MentorLeaveRequestItem[]
  previewSessions: PreviewSessionItem[]
  substituteCandidatesByKey: Record<string, SubstituteCandidateOption[]>
}

const leaveTypeLabels: Record<LeaveType, string> = {
  sick: 'Sick Leave',
  casual: 'Casual Leave',
  personal: 'Personal Leave',
  emergency: 'Emergency Leave',
  other: 'Other',
}

function statusBadge(status: LeaveStatus) {
  if (status === 'approved') return <Badge variant="success">Approved</Badge>
  if (status === 'rejected') return <Badge variant="danger">Rejected</Badge>
  if (status === 'cancelled') return <Badge variant="info">Cancelled</Badge>
  return <Badge variant="warning">Pending</Badge>
}

export default function MentorLeavePage() {
  const [data, setData] = useState<MentorLeaveResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [leaveType, setLeaveType] = useState<LeaveType>('casual')
  const [reason, setReason] = useState('')
  const [previewSessions, setPreviewSessions] = useState<PreviewSessionItem[]>([])
  const [candidatesByKey, setCandidatesByKey] = useState<
    Record<string, SubstituteCandidateOption[]>
  >({})
  const [resolutions, setResolutions] = useState<
    Record<
      string,
      { resolution: 'substituted' | 'not_held'; substituteMentorId: string }
    >
  >({})
  const [previewLoading, setPreviewLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const loadHistory = useCallback(async () => {
    try {
      setFetchError(false)
      const res = await apiFetch<MentorLeaveResponse>('/api/mentor/leave')
      setData(res)
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadHistory())
  }, [loadHistory])

  async function refreshPreview(nextStart: string, nextEnd: string) {
    if (!nextStart || !nextEnd || nextEnd < nextStart) {
      setPreviewSessions([])
      setCandidatesByKey({})
      return
    }
    setPreviewLoading(true)
    setFormError('')
    try {
      const res = await apiFetch<MentorLeaveResponse>(
        `/api/mentor/leave?previewStart=${encodeURIComponent(nextStart)}&previewEnd=${encodeURIComponent(nextEnd)}`
      )
      setPreviewSessions(res.previewSessions)
      setCandidatesByKey(res.substituteCandidatesByKey ?? {})
      setResolutions((prev) => {
        const next: typeof prev = {}
        for (const s of res.previewSessions) {
          const key = `${s.labId}_${s.sessionDate}`
          next[key] = prev[key] ?? {
            resolution: 'not_held',
            substituteMentorId: '',
          }
        }
        return next
      })
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Invalid leave date range.'
      )
      setPreviewSessions([])
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setFormError('')
    if (!startDate || !endDate) {
      setFormError('Choose both start date and end date.')
      return
    }
    if (endDate < startDate) {
      setFormError('End date cannot be earlier than start date.')
      return
    }
    if (reason.trim().length < 3) {
      setFormError('Provide a reason (at least 3 characters).')
      return
    }

    const resolutionList =
      data?.isAdmin && previewSessions.length > 0
        ? previewSessions.map((s) => {
            const key = `${s.labId}_${s.sessionDate}`
            const choice = resolutions[key] ?? {
              resolution: 'not_held',
              substituteMentorId: '',
            }
            return {
              labId: s.labId,
              sessionDate: s.sessionDate,
              resolution: choice.resolution,
              ...(choice.resolution === 'substituted'
                ? { substituteMentorId: choice.substituteMentorId }
                : {}),
            }
          })
        : undefined

    setSubmitting(true)
    try {
      const res = await apiFetch<{
        id: string
        request: MentorLeaveRequestItem
      }>('/api/mentor/leave', {
        method: 'POST',
        body: JSON.stringify({
          startDate,
          endDate,
          leaveType,
          reason: reason.trim(),
          ...(resolutionList ? { resolutions: resolutionList } : {}),
        }),
      })
      setData((prev) =>
        prev ? { ...prev, requests: [res.request, ...prev.requests] } : prev
      )
      setStartDate('')
      setEndDate('')
      setReason('')
      setPreviewSessions([])
      setResolutions({})
      toast.success(
        data?.isAdmin
          ? 'Founder leave recorded and session overrides applied.'
          : 'Leave request submitted to the Founder.'
      )
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not submit leave request.'
      setFormError(msg)
      toast.error(msg)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCancel(leaveId: string) {
    setCancellingId(leaveId)
    try {
      await apiFetch(`/api/mentor/leave/${leaveId}`, {
        method: 'PATCH',
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              requests: prev.requests.map((r) =>
                r.id === leaveId ? { ...r, status: 'cancelled' } : r
              ),
            }
          : prev
      )
      toast.success('Leave request cancelled.')
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not cancel request.'
      )
    } finally {
      setCancellingId(null)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState onRetry={loadHistory} />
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

  const selectClass =
    'rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue'

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Leave Management 🗓️</h1>
      <p className="mt-1 text-sm text-gray-500">
        {data.isAdmin
          ? 'Record your leave and assign substitutes or mark affected sessions Not held immediately.'
          : 'Apply for leave, preview affected sessions, and track approval status.'}
      </p>

      {/* Application Form */}
      <Card className="mt-6 max-w-2xl">
        <h2 className="text-lg font-bold text-deep-blue mb-4">
          {data.isAdmin ? 'Record Founder Leave' : 'Apply for Leave'}
        </h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="startDate"
                className="text-sm font-medium text-deep-blue"
              >
                Start Date *
              </label>
              <input
                id="startDate"
                type="date"
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value
                  const nextEnd = !endDate || endDate < val ? val : endDate
                  setStartDate(val)
                  setEndDate(nextEnd)
                  void refreshPreview(val, nextEnd)
                }}
                className={selectClass}
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="endDate"
                className="text-sm font-medium text-deep-blue"
              >
                End Date *
              </label>
              <input
                id="endDate"
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => {
                  const val = e.target.value
                  setEndDate(val)
                  void refreshPreview(startDate, val)
                }}
                className={selectClass}
                required
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="leaveType"
              className="text-sm font-medium text-deep-blue"
            >
              Leave Type *
            </label>
            <select
              id="leaveType"
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value as LeaveType)}
              className={selectClass}
            >
              {Object.entries(leaveTypeLabels).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="reason"
              className="text-sm font-medium text-deep-blue"
            >
              Reason *
            </label>
            <textarea
              id="reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly describe the reason for your leave…"
              className={selectClass}
              required
            />
          </div>

          {/* Affected Sessions Preview (+ Founder direct resolution) */}
          {previewLoading ? (
            <p className="text-xs text-gray-500">Checking affected sessions…</p>
          ) : startDate && endDate && endDate >= startDate ? (
            <div className="rounded-lab border border-blue-light bg-blue-light/30 p-4">
              <p className="text-sm font-semibold text-deep-blue">
                Affected Sessions ({previewSessions.length})
              </p>
              {previewSessions.length === 0 ? (
                <p className="mt-1 text-xs text-gray-600">
                  No scheduled sessions fall within {startDate} to {endDate}.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {previewSessions.map((s) => {
                    const key = `${s.labId}_${s.sessionDate}`
                    const choice = resolutions[key] ?? {
                      resolution: 'not_held',
                      substituteMentorId: '',
                    }
                    const candidates = candidatesByKey[key] ?? []
                    return (
                      <div
                        key={key}
                        className="rounded-lab border border-gray-200 bg-white p-3 text-sm"
                      >
                        <div className="font-semibold text-deep-blue">
                          {s.labName} — Session {s.sessionNumber}
                        </div>
                        <p className="text-xs text-gray-500">
                          {s.sessionDate} · {s.startTimeLabel}
                        </p>

                        {data.isAdmin && (
                          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              value={choice.resolution}
                              onChange={(e) =>
                                setResolutions((prev) => ({
                                  ...prev,
                                  [key]: {
                                    resolution: e.target.value as
                                      | 'substituted'
                                      | 'not_held',
                                    substituteMentorId:
                                      prev[key]?.substituteMentorId ?? '',
                                  },
                                }))
                              }
                              className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-xs text-deep-blue"
                            >
                              <option value="substituted">
                                Assign Substitute Mentor
                              </option>
                              <option value="not_held">
                                Mark Session Not Held (notify students)
                              </option>
                            </select>

                            {choice.resolution === 'substituted' && (
                              <select
                                value={choice.substituteMentorId}
                                onChange={(e) =>
                                  setResolutions((prev) => ({
                                    ...prev,
                                    [key]: {
                                      resolution: 'substituted',
                                      substituteMentorId: e.target.value,
                                    },
                                  }))
                                }
                                className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-xs text-deep-blue"
                              >
                                <option value="">Select substitute…</option>
                                {candidates.map((c) => (
                                  <option
                                    key={c.uid}
                                    value={c.uid}
                                    disabled={!c.available}
                                  >
                                    {c.name}
                                    {!c.available && c.reason
                                      ? ` — Unavailable (${c.reason})`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}

          {formError && (
            <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
              {formError}
            </p>
          )}

          <Button type="submit" size="lg" loading={submitting}>
            {data.isAdmin ? 'Record Founder Leave' : 'Submit Leave Request'}
          </Button>
        </form>
      </Card>

      {/* Leave History */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        My Leave History
      </h2>
      {data.requests.length === 0 ? (
        <p className="mt-3 text-sm text-gray-400">No leave requests yet.</p>
      ) : (
        <div className="mt-4 space-y-4">
          {data.requests.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-deep-blue">
                      {r.startDate === r.endDate
                        ? r.startDate
                        : `${r.startDate} → ${r.endDate}`}
                    </span>
                    <Badge variant="info">{leaveTypeLabels[r.leaveType]}</Badge>
                    {statusBadge(r.status)}
                    {r.isFounderLeave && (
                      <Badge variant="info">Founder Auto-Approved</Badge>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm text-gray-700">{r.reason}</p>
                  {r.status === 'rejected' && r.rejectionReason && (
                    <p className="mt-2 rounded bg-red-50 px-3 py-1.5 text-xs text-seat-reserved">
                      Rejection reason: {r.rejectionReason}
                    </p>
                  )}
                </div>

                {r.status === 'pending' && (
                  <Button
                    size="sm"
                    variant="danger"
                    loading={cancellingId === r.id}
                    onClick={() => handleCancel(r.id)}
                  >
                    Cancel Request
                  </Button>
                )}
              </div>

              {r.affectedSessions.length > 0 && (
                <div className="mt-4 border-t border-blue-light pt-3">
                  <p className="text-xs font-semibold text-gray-500 mb-2">
                    Affected Sessions ({r.affectedSessions.length})
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {r.affectedSessions.map((s) => (
                      <div
                        key={`${s.labId}_${s.sessionDate}`}
                        className="rounded-lab border border-blue-light bg-blue-light/20 px-3 py-2 text-xs"
                      >
                        <p className="font-semibold text-deep-blue">
                          {s.labName} · Session {s.sessionNumber}
                        </p>
                        <p className="text-gray-600">
                          {s.sessionDate} · {s.startTimeLabel}
                        </p>
                        {s.resolution === 'substituted' && (
                          <p className="mt-1 font-medium text-electric-blue">
                            Substitute: {s.substituteMentorName ?? 'Assigned'}
                          </p>
                        )}
                        {s.resolution === 'not_held' && (
                          <p className="mt-1 font-medium text-amber-700">
                            Session marked Not held
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
