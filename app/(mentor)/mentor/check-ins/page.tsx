'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import { TableSkeleton } from '@/components/ui/Skeleton'
import type { MentorDashboardPayload, MentorSessionItem } from '../page'

function formatTime(millis: number | null): string {
  if (!millis) return '—'
  return new Date(millis).toLocaleTimeString('en-US', {
    timeZone: 'Asia/Colombo',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function renderStatus(item: MentorSessionItem) {
  switch (item.status) {
    case 'on_time':
      return <Badge variant="success">On time</Badge>
    case 'late':
      return <Badge variant="warning">Late ({item.lateMinutes} min)</Badge>
    case 'absent':
      return <Badge variant="danger">Absent</Badge>
    case 'on_leave':
      return <Badge variant="info">On leave</Badge>
    case 'substituted':
      return <Badge variant="info">Substituted</Badge>
    case 'not_held':
      return <Badge variant="danger">Not held</Badge>
    case 'open':
      return <Badge variant="success">Open now</Badge>
    default:
      return <Badge variant="info">Upcoming</Badge>
  }
}

export default function MentorCheckInHistoryPage() {
  const [history, setHistory] = useState<MentorSessionItem[] | null>(null)
  const [fetchError, setFetchError] = useState('')

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<MentorDashboardPayload>('/api/mentor/dashboard')
      setFetchError('')
      setHistory(res.checkInHistory)
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Failed to load check-in history.'
      )
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadHistory())
  }, [loadHistory])

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState message={fetchError} onRetry={loadHistory} />
      </div>
    )
  }

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Check-In History ⏱️</h1>
      <p className="mt-1 text-sm text-gray-500">
        Your session attendance record across all assigned labs (Asia/Colombo).
      </p>

      {!history ? (
        <div className="mt-6">
          <TableSkeleton rows={6} />
        </div>
      ) : history.length === 0 ? (
        <Card className="mt-6 max-w-md">
          <p className="text-sm text-gray-500">
            No past or current sessions recorded yet.
          </p>
        </Card>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Lab</th>
                <th className="px-4 py-3 font-medium">Session</th>
                <th className="px-4 py-3 font-medium">Scheduled</th>
                <th className="px-4 py-3 font-medium">Check-In</th>
                <th className="px-4 py-3 font-medium">Check-Out</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map((item) => (
                <tr
                  key={`${item.labId}_${item.dateYmd}_${item.sessionNumber}`}
                  className="border-b border-blue-light/60"
                >
                  <td className="px-4 py-3 font-medium text-deep-blue">
                    {item.dateYmd}
                  </td>
                  <td className="px-4 py-3 text-deep-blue">
                    {item.labName}
                    {item.isSubstitute && (
                      <span className="ml-1.5 text-xs text-electric-blue">
                        (Sub)
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    Session {item.sessionNumber} (W{item.weekNumber})
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {formatTime(item.startAtMillis)} –{' '}
                    {formatTime(item.endAtMillis)}
                  </td>
                  <td className="px-4 py-3 text-deep-blue">
                    {formatTime(item.checkInAtMillis)}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {formatTime(item.checkOutAtMillis)}
                  </td>
                  <td className="px-4 py-3">{renderStatus(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
