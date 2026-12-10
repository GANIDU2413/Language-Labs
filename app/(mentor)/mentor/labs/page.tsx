'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import { CardGridSkeleton } from '@/components/ui/Skeleton'
import type { MentorDashboardPayload } from '../page'

export default function MentorLabsPage() {
  const [data, setData] = useState<MentorDashboardPayload | null>(null)
  const [fetchError, setFetchError] = useState('')

  const loadLabs = useCallback(async () => {
    try {
      const res = await apiFetch<MentorDashboardPayload>('/api/mentor/dashboard')
      setFetchError('')
      setData(res)
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Failed to load labs.')
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadLabs())
  }, [loadLabs])

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState message={fetchError} onRetry={loadLabs} />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <CardGridSkeleton count={3} cardClassName="h-64" />
      </div>
    )
  }

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">My Labs 🧪</h1>
      <p className="mt-1 text-sm text-gray-500">
        All labs assigned to you with enrolled students, schedule, weeks, and resources.
      </p>

      {data.myLabs.length === 0 ? (
        <Card className="mt-6 max-w-lg">
          <p className="text-sm text-gray-500">
            No labs are assigned to you yet.
          </p>
        </Card>
      ) : (
        <div className="mt-6 flex flex-col gap-6">
          {data.myLabs.map((lab) => (
            <Card key={lab.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold text-deep-blue">
                      {lab.name}
                    </h2>
                    {lab.labTypeName && (
                      <Badge variant="info">🏷️ {lab.labTypeName}</Badge>
                    )}
                    {lab.needsScheduleReview && (
                      <Badge variant="warning">⚠️ Schedule needs review</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-gray-600">
                    🕕 {lab.schedule} · Week {lab.currentWeek} (Completed:{' '}
                    {lab.weekCompleted} / {Math.ceil(lab.totalSessions / 2)})
                  </p>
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

              <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Students */}
                <div className="rounded-lab bg-blue-light/40 p-4">
                  <h3 className="text-sm font-bold text-deep-blue">
                    👥 Enrolled Students ({lab.students.length} / 6)
                  </h3>
                  {lab.students.length === 0 ? (
                    <p className="mt-2 text-xs text-gray-500">
                      No confirmed students yet.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-blue-light text-sm">
                      {lab.students.map((st) => (
                        <li
                          key={st.studentId}
                          className="flex items-center justify-between py-2"
                        >
                          <div>
                            <p className="font-medium text-deep-blue">
                              {st.studentName}
                            </p>
                            <p className="text-xs text-gray-500">
                              {st.studentEmail}
                            </p>
                          </div>
                          <Badge variant="info">Desk {st.seatNumber}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Approved Resources */}
                <div className="rounded-lab bg-blue-light/40 p-4">
                  <h3 className="text-sm font-bold text-deep-blue">
                    📁 Lab Resources ({lab.resources.length})
                  </h3>
                  {lab.resources.length === 0 ? (
                    <p className="mt-2 text-xs text-gray-500">
                      No approved resources for this lab&apos;s type yet.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-blue-light text-sm">
                      {lab.resources.map((res) => (
                        <li
                          key={res.id}
                          className="flex items-center justify-between py-2"
                        >
                          <span className="truncate font-medium text-deep-blue">
                            {res.title}
                          </span>
                          <Badge variant="warning">Week {res.unlockWeek}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                {lab.status === 'ongoing' && (
                  <Link href={`/mentor/attendance?lab=${lab.id}`}>
                    <Button size="sm">📋 Mark Student Attendance</Button>
                  </Link>
                )}
                {lab.status !== 'completed' && (
                  <Link href={`/mentor/zoom-links?lab=${lab.id}`}>
                    <Button size="sm" variant="secondary">
                      📹 Manage Zoom Links
                    </Button>
                  </Link>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {data.substituteSessions.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-bold text-deep-blue">
            🔄 Substitute Sessions Assigned to You
          </h2>
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            {data.substituteSessions.map((s) => (
              <Card key={`${s.labId}_${s.dateYmd}`}>
                <p className="font-bold text-deep-blue">{s.labName}</p>
                <p className="mt-1 text-sm text-gray-600">
                  {s.dateYmd} · Session {s.sessionNumber}
                </p>
                <div className="mt-3 flex gap-2">
                  <Link href={`/mentor/attendance?lab=${s.labId}&session=${s.sessionNumber}`}>
                    <Button size="sm" variant="secondary">
                      📋 Session Attendance
                    </Button>
                  </Link>
                  <Link href={`/mentor/zoom-links?lab=${s.labId}`}>
                    <Button size="sm" variant="secondary">
                      📹 Zoom Link
                    </Button>
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
