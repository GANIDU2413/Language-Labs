'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { MentorSessionEffectiveStatus } from '@/types'

interface AttendanceRow {
  rowKey: string
  attendanceDocId: string
  labId: string
  labName: string
  mentorId: string
  mentorName: string
  isFounder: boolean
  isSubstituteAssignment: boolean
  originalMentorName?: string | null
  substituteMentorName?: string | null
  sessionNumber: number
  weekNumber: number
  sessionDate: string
  startAtMillis: number
  endAtMillis: number
  effectiveStatus: MentorSessionEffectiveStatus
  substitutePunctuality?: MentorSessionEffectiveStatus | null
  lateMinutes: number
  checkInAtMillis: number | null
  checkOutAtMillis: number | null
  correctedByAdmin: boolean
  correctionReason: string | null
}

interface MonthlyTotalRow {
  mentorId: string
  mentorName: string
  monthYmd: string
  totalSessions: number
  onTime: number
  late: number
  absent: number
  onLeave: number
  substituted: number
  notHeld: number
  totalLateMinutes: number
}

interface AuditItem {
  id: string
  attendanceDocId: string
  labId: string
  labName: string
  sessionDate: string
  sessionNumber: number
  mentorId: string
  mentorName: string
  previousValue: {
    status: MentorSessionEffectiveStatus
    lateMinutes: number
    checkInAtMillis: number | null
    checkOutAtMillis: number | null
  }
  newValue: {
    status: MentorSessionEffectiveStatus
    lateMinutes: number
    checkInAtMillis: number | null
    checkOutAtMillis: number | null
  }
  reason: string
  changedByName: string
  changedAtMillis: number
}

interface AdminMentorAttendanceResponse {
  todayYmd: string
  rows: AttendanceRow[]
  monthlyTotals: MonthlyTotalRow[]
  audits: AuditItem[]
  mentors: { uid: string; name: string; isFounder: boolean; active: boolean }[]
  labs: { id: string; name: string; status: string }[]
}

function formatColomboTime(millis: number | null): string {
  if (!millis) return '—'
  return new Date(millis).toLocaleTimeString('en-US', {
    timeZone: 'Asia/Colombo',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatColomboHHmmInput(millis: number | null): string {
  if (!millis) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(millis))
}

function statusBadge(
  status: MentorSessionEffectiveStatus,
  lateMinutes: number
) {
  switch (status) {
    case 'on_time':
      return <Badge variant="success">On time</Badge>
    case 'late':
      return <Badge variant="warning">Late ({lateMinutes} min)</Badge>
    case 'absent':
      return <Badge variant="danger">Absent</Badge>
    case 'on_leave':
      return <Badge variant="info">On leave</Badge>
    case 'substituted':
      return <Badge variant="info">Substituted</Badge>
    case 'not_held':
      return <Badge variant="warning">Session not held</Badge>
    case 'open':
      return <Badge variant="success">Open now</Badge>
    default:
      return <Badge variant="info">Upcoming</Badge>
  }
}

export default function AdminMentorAttendancePage() {
  const [data, setData] = useState<AdminMentorAttendanceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const [mentorId, setMentorId] = useState('')
  const [labId, setLabId] = useState('')
  const [month, setMonth] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  const [correcting, setCorrecting] = useState<AttendanceRow | null>(null)
  const [newStatus, setNewStatus] = useState<'on_time' | 'late' | 'absent'>(
    'on_time'
  )
  const [lateMinutes, setLateMinutes] = useState(5)
  const [checkInTimeHHmm, setCheckInTimeHHmm] = useState('')
  const [checkOutTimeHHmm, setCheckOutTimeHHmm] = useState('')
  const [reason, setReason] = useState('')
  const [correctBusy, setCorrectBusy] = useState(false)
  const [correctError, setCorrectError] = useState('')

  const loadData = useCallback(async () => {
    try {
      setFetchError(false)
      const params = new URLSearchParams()
      if (mentorId) params.set('mentorId', mentorId)
      if (labId) params.set('labId', labId)
      if (month) params.set('month', month)
      if (startDate) params.set('startDate', startDate)
      if (endDate) params.set('endDate', endDate)
      const qs = params.toString()
      const res = await apiFetch<AdminMentorAttendanceResponse>(
        `/api/admin/mentor-attendance${qs ? `?${qs}` : ''}`
      )
      setData(res)
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [mentorId, labId, month, startDate, endDate])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

  function openCorrection(row: AttendanceRow) {
    setCorrecting(row)
    const initialStatus =
      row.effectiveStatus === 'late'
        ? 'late'
        : row.effectiveStatus === 'absent'
          ? 'absent'
          : 'on_time'
    setNewStatus(initialStatus)
    setLateMinutes(row.lateMinutes > 0 ? row.lateMinutes : 5)
    setCheckInTimeHHmm(formatColomboHHmmInput(row.checkInAtMillis))
    setCheckOutTimeHHmm(formatColomboHHmmInput(row.checkOutAtMillis))
    setReason('')
    setCorrectError('')
  }

  async function submitCorrection(e: React.FormEvent) {
    e.preventDefault()
    if (!correcting) return
    if (reason.trim().length < 3) {
      setCorrectError('Enter a clear reason (at least 3 characters).')
      return
    }
    setCorrectBusy(true)
    setCorrectError('')
    try {
      await apiFetch('/api/admin/mentor-attendance', {
        method: 'PATCH',
        body: JSON.stringify({
          labId: correcting.labId,
          sessionDate: correcting.sessionDate,
          mentorId: correcting.mentorId,
          newStatus,
          ...(newStatus === 'late' ? { lateMinutes: Number(lateMinutes) || 1 } : {}),
          ...(newStatus !== 'absent' && checkInTimeHHmm
            ? { checkInTimeHHmm }
            : {}),
          ...(newStatus !== 'absent' && checkOutTimeHHmm
            ? { checkOutTimeHHmm }
            : {}),
          reason: reason.trim(),
        }),
      })
      toast.success('Attendance record updated and audited.')
      setCorrecting(null)
      await loadData()
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update attendance.'
      setCorrectError(msg)
      toast.error(msg)
    } finally {
      setCorrectBusy(false)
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
        Mentor Attendance (HRM) 🕒
      </h1>
      <p className="mt-1 text-sm text-gray-500">
        View session check-ins across all mentors and the Founder, inspect
        monthly totals, and correct records with a full audit trail.
      </p>

      {/* Filters */}
      <Card className="mt-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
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
            <label className="text-xs font-medium text-gray-500">Month</label>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-gray-500">To Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="flex items-end">
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => {
                setMentorId('')
                setLabId('')
                setMonth('')
                setStartDate('')
                setEndDate('')
              }}
            >
              Reset Filters
            </Button>
          </div>
        </div>
      </Card>

      {/* Monthly Totals per Mentor */}
      <h2 className="mt-8 text-lg font-bold text-deep-blue">
        Monthly Totals per Mentor
      </h2>
      {data.monthlyTotals.length === 0 ? (
        <p className="mt-2 text-sm text-gray-400">
          No sessions match the current filters.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Mentor</th>
                <th className="px-4 py-3 font-medium">Month</th>
                <th className="px-4 py-3 font-medium">Sessions</th>
                <th className="px-4 py-3 font-medium">On Time</th>
                <th className="px-4 py-3 font-medium">Late</th>
                <th className="px-4 py-3 font-medium">Absent</th>
                <th className="px-4 py-3 font-medium">On Leave</th>
                <th className="px-4 py-3 font-medium">Substituted</th>
                <th className="px-4 py-3 font-medium">Not Held</th>
              </tr>
            </thead>
            <tbody>
              {data.monthlyTotals.map((t) => (
                <tr
                  key={`${t.mentorId}_${t.monthYmd}`}
                  className="border-b border-blue-light/60"
                >
                  <td className="px-4 py-3 font-medium text-deep-blue">
                    {t.mentorName}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{t.monthYmd}</td>
                  <td className="px-4 py-3 font-semibold text-deep-blue">
                    {t.totalSessions}
                  </td>
                  <td className="px-4 py-3 text-green-700 font-medium">
                    {t.onTime}
                  </td>
                  <td className="px-4 py-3 text-amber-700 font-medium">
                    {t.late}
                    {t.totalLateMinutes > 0 && (
                      <span className="ml-1 text-xs font-normal text-gray-500">
                        ({t.totalLateMinutes}m)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-seat-reserved font-medium">
                    {t.absent}
                  </td>
                  <td className="px-4 py-3 text-electric-blue font-medium">
                    {t.onLeave}
                  </td>
                  <td className="px-4 py-3 text-electric-blue font-medium">
                    {t.substituted}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{t.notHeld}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Per-Session Attendance Table */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        Session Attendance Log ({data.rows.length})
      </h2>
      {data.rows.length === 0 ? (
        <p className="mt-2 text-sm text-gray-400">
          No session attendance rows found.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Mentor</th>
                <th className="px-4 py-3 font-medium">Lab &amp; Session</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Check-In</th>
                <th className="px-4 py-3 font-medium">Check-Out</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr
                  key={row.rowKey}
                  className="border-b border-blue-light/60 align-top"
                >
                  <td className="px-4 py-3 text-gray-700 whitespace-nowrap">
                    {row.sessionDate}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium text-deep-blue">
                      {row.mentorName}
                    </span>
                    {row.isFounder && (
                      <span className="ml-1.5 text-xs text-electric-blue font-semibold">
                        (Founder)
                      </span>
                    )}
                    {row.isSubstituteAssignment && row.originalMentorName && (
                      <p className="text-xs text-gray-500">
                        Covering for {row.originalMentorName}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-deep-blue">
                      {row.labName}
                    </div>
                    <div className="text-xs text-gray-500">
                      Session {row.sessionNumber} (Week {row.weekNumber})
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {statusBadge(row.effectiveStatus, row.lateMinutes)}
                      {row.isSubstituteAssignment &&
                        row.substitutePunctuality &&
                        row.substitutePunctuality !== 'open' &&
                        row.substitutePunctuality !== 'upcoming' &&
                        statusBadge(row.substitutePunctuality, row.lateMinutes)}
                    </div>
                    {row.effectiveStatus === 'on_leave' &&
                      row.substituteMentorName && (
                        <p className="mt-1 text-xs text-gray-500">
                          Covered by {row.substituteMentorName}
                        </p>
                      )}
                    {row.correctedByAdmin && row.correctionReason && (
                      <p className="mt-1 text-xs text-amber-800">
                        Corrected: {row.correctionReason}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                    {formatColomboTime(row.checkInAtMillis)}
                  </td>
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                    {formatColomboTime(row.checkOutAtMillis)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {row.effectiveStatus !== 'on_leave' &&
                      row.effectiveStatus !== 'not_held' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openCorrection(row)}
                        >
                          Correct
                        </Button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Audit Trail */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        Attendance Correction Audit Trail ({data.audits.length})
      </h2>
      {data.audits.length === 0 ? (
        <p className="mt-2 text-sm text-gray-400">
          No manual attendance corrections recorded yet.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Changed At</th>
                <th className="px-4 py-3 font-medium">Changed By</th>
                <th className="px-4 py-3 font-medium">Mentor &amp; Session</th>
                <th className="px-4 py-3 font-medium">Original → New</th>
                <th className="px-4 py-3 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody>
              {data.audits.map((a) => (
                <tr key={a.id} className="border-b border-blue-light/60">
                  <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                    {new Date(a.changedAtMillis).toLocaleString('en-GB', {
                      timeZone: 'Asia/Colombo',
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-4 py-3 font-medium text-deep-blue">
                    {a.changedByName}
                  </td>
                  <td className="px-4 py-3 text-deep-blue">
                    <span className="font-semibold">{a.mentorName}</span> —{' '}
                    {a.labName} ({a.sessionDate}, S{a.sessionNumber})
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-gray-600">
                      {a.previousValue.status}
                      {a.previousValue.lateMinutes > 0
                        ? ` (${a.previousValue.lateMinutes}m)`
                        : ''}
                    </span>{' '}
                    →{' '}
                    <span className="font-semibold text-deep-blue">
                      {a.newValue.status}
                      {a.newValue.lateMinutes > 0
                        ? ` (${a.newValue.lateMinutes}m)`
                        : ''}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-700">{a.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Correction Modal */}
      {correcting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md">
            <h3 className="text-lg font-bold text-deep-blue">
              Correct Attendance
            </h3>
            <p className="mt-1 text-xs text-gray-500">
              {correcting.mentorName} · {correcting.labName} (
              {correcting.sessionDate}, Session {correcting.sessionNumber})
            </p>

            <form onSubmit={submitCorrection} className="mt-4 space-y-3">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-deep-blue">
                  New Status *
                </label>
                <select
                  value={newStatus}
                  onChange={(e) =>
                    setNewStatus(
                      e.target.value as 'on_time' | 'late' | 'absent'
                    )
                  }
                  className={inputClass}
                >
                  <option value="on_time">On time</option>
                  <option value="late">Late</option>
                  <option value="absent">Absent</option>
                </select>
              </div>

              {newStatus === 'late' && (
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-deep-blue">
                    Minutes Late *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={lateMinutes}
                    onChange={(e) => setLateMinutes(Number(e.target.value))}
                    className={inputClass}
                  />
                </div>
              )}

              {newStatus !== 'absent' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-deep-blue">
                      Check-In Time (Colombo)
                    </label>
                    <input
                      type="time"
                      value={checkInTimeHHmm}
                      onChange={(e) => setCheckInTimeHHmm(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-deep-blue">
                      Check-Out Time (Colombo)
                    </label>
                    <input
                      type="time"
                      value={checkOutTimeHHmm}
                      onChange={(e) => setCheckOutTimeHHmm(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-deep-blue">
                  Required Correction Reason *
                </label>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why is this attendance record being corrected?"
                  className={inputClass}
                  required
                />
              </div>

              {correctError && (
                <p className="text-xs text-seat-reserved">{correctError}</p>
              )}

              <div className="mt-4 flex justify-end gap-3">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setCorrecting(null)}
                  disabled={correctBusy}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={correctBusy}>
                  Save Correction
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  )
}
