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

interface AdminLeaveRequestItem {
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
  sessionCandidates: Record<string, SubstituteCandidateOption[]>
  rejectionReason: string | null
  reviewedByName: string | null
  createdAtMillis: number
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

export default function AdminLeaveRequestsPage() {
  const [requests, setRequests] = useState<AdminLeaveRequestItem[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  // Resolution state keyed by `${leaveId}__${labId}_${sessionDate}`
  const [resolutions, setResolutions] = useState<
    Record<
      string,
      { resolution: 'substituted' | 'not_held'; substituteMentorId: string }
    >
  >({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<AdminLeaveRequestItem | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')
  const [rejectError, setRejectError] = useState('')

  const loadAll = useCallback(async () => {
    try {
      setFetchError(false)
      const res = await apiFetch<{ requests: AdminLeaveRequestItem[] }>(
        '/api/admin/leave'
      )
      setRequests(res.requests)
      setResolutions((prev) => {
        const next: typeof prev = { ...prev }
        for (const r of res.requests) {
          if (r.status !== 'pending') continue
          for (const s of r.affectedSessions) {
            const fullKey = `${r.id}__${s.labId}_${s.sessionDate}`
            if (!next[fullKey]) {
              const candidates =
                r.sessionCandidates[`${s.labId}_${s.sessionDate}`] ?? []
              const firstFree = candidates.find((c) => c.available)
              next[fullKey] = {
                resolution: firstFree ? 'substituted' : 'not_held',
                substituteMentorId: firstFree?.uid ?? '',
              }
            }
          }
        }
        return next
      })
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadAll())
  }, [loadAll])

  async function handleApprove(req: AdminLeaveRequestItem) {
    setBusyId(req.id)
    try {
      const resolutionPayload = req.affectedSessions.map((s) => {
        const key = `${req.id}__${s.labId}_${s.sessionDate}`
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

      await apiFetch(`/api/admin/leave/${req.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'approve',
          resolutions: resolutionPayload,
        }),
      })
      toast.success(`Approved leave for ${req.mentorName}.`)
      await loadAll()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not approve leave request.'
      )
    } finally {
      setBusyId(null)
    }
  }

  async function confirmReject() {
    if (!rejecting) return
    const trimmed = rejectionReason.trim()
    if (trimmed.length < 3) {
      setRejectError('Provide a short reason for rejecting this leave request.')
      return
    }
    setBusyId(rejecting.id)
    setRejectError('')
    try {
      await apiFetch(`/api/admin/leave/${rejecting.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'reject', rejectionReason: trimmed }),
      })
      toast.success(`Rejected leave request from ${rejecting.mentorName}.`)
      setRejecting(null)
      setRejectionReason('')
      await loadAll()
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not reject request.'
      setRejectError(msg)
      toast.error(msg)
    } finally {
      setBusyId(null)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState onRetry={loadAll} />
      </div>
    )
  }

  if (loading || !requests) {
    return (
      <div className="flex justify-center px-4 py-20 sm:px-8">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  const pending = requests.filter((r) => r.status === 'pending')
  const history = requests.filter((r) => r.status !== 'pending')

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">
        Mentor Leave Requests 🗓️
      </h1>
      <p className="mt-1 text-sm text-gray-500">
        Approve leave requests by assigning a free substitute mentor or marking
        affected sessions as Not held.
      </p>

      {/* Pending Requests */}
      <h2 className="mt-8 text-lg font-bold text-deep-blue">
        Pending Approval ({pending.length})
      </h2>
      {pending.length === 0 ? (
        <Card className="mt-3">
          <p className="text-sm text-gray-500">
            No pending mentor leave requests right now.
          </p>
        </Card>
      ) : (
        <div className="mt-4 space-y-5">
          {pending.map((req) => (
            <Card key={req.id} className="border-amber-300 bg-amber-50/30">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-deep-blue">
                      {req.mentorName}
                    </span>
                    <Badge variant="warning">Pending</Badge>
                    <Badge variant="info">{leaveTypeLabels[req.leaveType]}</Badge>
                  </div>
                  <p className="mt-1 text-sm font-medium text-deep-blue/80">
                    {req.startDate === req.endDate
                      ? req.startDate
                      : `${req.startDate} → ${req.endDate}`}
                  </p>
                  <p className="mt-1 text-sm text-gray-700">{req.reason}</p>
                </div>

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    loading={busyId === req.id}
                    onClick={() => handleApprove(req)}
                  >
                    Approve &amp; Save
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busyId === req.id}
                    onClick={() => {
                      setRejecting(req)
                      setRejectionReason('')
                      setRejectError('')
                    }}
                  >
                    Reject
                  </Button>
                </div>
              </div>

              <div className="mt-4 border-t border-amber-200/70 pt-3">
                <p className="text-xs font-semibold text-deep-blue/70 mb-2">
                  Affected Lab Sessions ({req.affectedSessions.length})
                </p>
                {req.affectedSessions.length === 0 ? (
                  <p className="text-xs text-gray-500">
                    No scheduled lab sessions fall on these dates.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {req.affectedSessions.map((s) => {
                      const subKey = `${s.labId}_${s.sessionDate}`
                      const fullKey = `${req.id}__${subKey}`
                      const choice = resolutions[fullKey] ?? {
                        resolution: 'not_held',
                        substituteMentorId: '',
                      }
                      const candidates = req.sessionCandidates[subKey] ?? []
                      return (
                        <div
                          key={subKey}
                          className="rounded-lab border border-gray-200 bg-white p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-deep-blue">
                                {s.labName} — Session {s.sessionNumber}
                              </p>
                              <p className="text-xs text-gray-500">
                                {s.sessionDate} · {s.startTimeLabel}
                              </p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              value={choice.resolution}
                              onChange={(e) =>
                                setResolutions((prev) => ({
                                  ...prev,
                                  [fullKey]: {
                                    resolution: e.target.value as
                                      | 'substituted'
                                      | 'not_held',
                                    substituteMentorId:
                                      prev[fullKey]?.substituteMentorId ?? '',
                                  },
                                }))
                              }
                              className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-xs text-deep-blue"
                            >
                              <option value="substituted">
                                Assign Substitute Mentor
                              </option>
                              <option value="not_held">
                                Session Not Held (emails students)
                              </option>
                            </select>

                            {choice.resolution === 'substituted' && (
                              <select
                                value={choice.substituteMentorId}
                                onChange={(e) =>
                                  setResolutions((prev) => ({
                                    ...prev,
                                    [fullKey]: {
                                      resolution: 'substituted',
                                      substituteMentorId: e.target.value,
                                    },
                                  }))
                                }
                                className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-xs text-deep-blue"
                              >
                                <option value="">
                                  Select substitute mentor…
                                </option>
                                {candidates.map((c) => (
                                  <option
                                    key={c.uid}
                                    value={c.uid}
                                    disabled={!c.available}
                                  >
                                    {c.name}
                                    {c.isFounder ? ' (Founder)' : ''}
                                    {!c.available && c.reason
                                      ? ` — Unavailable: ${c.reason}`
                                      : ''}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* History */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        Leave History ({history.length})
      </h2>
      {history.length === 0 ? (
        <p className="mt-3 text-sm text-gray-400">No reviewed requests yet.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {history.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-deep-blue">
                    {r.mentorName}
                  </span>
                  <Badge variant="info">{leaveTypeLabels[r.leaveType]}</Badge>
                  {statusBadge(r.status)}
                  {r.isFounderLeave && (
                    <Badge variant="info">Founder Auto-Approved</Badge>
                  )}
                </div>
                <span className="text-xs text-gray-500">
                  {r.startDate === r.endDate
                    ? r.startDate
                    : `${r.startDate} → ${r.endDate}`}
                </span>
              </div>
              <p className="mt-2 text-sm text-gray-700">{r.reason}</p>
              {r.status === 'rejected' && r.rejectionReason && (
                <p className="mt-2 rounded bg-red-50 px-3 py-1.5 text-xs text-seat-reserved">
                  Rejection reason: {r.rejectionReason}
                </p>
              )}
              {r.affectedSessions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.affectedSessions.map((s) => (
                    <span
                      key={`${s.labId}_${s.sessionDate}`}
                      className="rounded-lab bg-blue-light/50 px-2.5 py-1 text-xs text-deep-blue"
                    >
                      {s.labName} ({s.sessionDate}):{' '}
                      {s.resolution === 'substituted'
                        ? `Substituted by ${s.substituteMentorName ?? 'Mentor'}`
                        : s.resolution === 'not_held'
                          ? 'Not held'
                          : 'Scheduled'}
                    </span>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* Reject Modal */}
      {rejecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md">
            <h3 className="text-lg font-bold text-deep-blue">
              Reject Leave — {rejecting.mentorName}
            </h3>
            <p className="mt-1 text-xs text-gray-500">
              {rejecting.startDate} to {rejecting.endDate}
            </p>
            <textarea
              rows={3}
              value={rejectionReason}
              onChange={(e) => {
                setRejectionReason(e.target.value)
                setRejectError('')
              }}
              placeholder="Write a clear rejection reason…"
              className="mt-4 w-full rounded-lab border border-gray-300 bg-lab-white px-3.5 py-2.5 text-sm text-deep-blue outline-none focus:border-deep-blue"
            />
            {rejectError && (
              <p className="mt-2 text-xs text-seat-reserved">{rejectError}</p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button
                variant="ghost"
                onClick={() => {
                  setRejecting(null)
                  setRejectionReason('')
                  setRejectError('')
                }}
                disabled={busyId === rejecting.id}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={busyId === rejecting.id}
                onClick={confirmReject}
              >
                Confirm Reject
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
