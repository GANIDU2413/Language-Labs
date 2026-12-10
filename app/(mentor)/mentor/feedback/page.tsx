'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

interface AnonymousFeedbackItem {
  id: string
  labId: string
  labName: string
  rating: number
  comment: string
  weekLabel: string
}

interface LabFeedbackGroup {
  labId: string
  labName: string
  count: number
  averageRating: number | null
  averageHidden: boolean
  entries: AnonymousFeedbackItem[]
}

interface MentorFeedbackResponse {
  totalVisibleCount: number
  overallAverageRating: number | null
  overallAverageHidden: boolean
  labs: LabFeedbackGroup[]
  minCountForAverage: number
}

export default function MentorFeedbackPage() {
  const [data, setData] = useState<MentorFeedbackResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)

  const loadData = useCallback(async () => {
    try {
      setFetchError(false)
      const res = await apiFetch<MentorFeedbackResponse>('/api/mentor/feedback')
      setData(res)
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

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

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Student Feedback ⭐</h1>
      <p className="mt-1 text-sm text-gray-500">
        Anonymous feedback submitted for your labs. Student identities and
        exact submission timestamps are hidden.
      </p>

      {/* Overall Summary */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-2xl">
        <Card>
          <p className="text-xs font-medium text-gray-500">
            Total Visible Feedback
          </p>
          <p className="mt-1 text-2xl font-bold text-deep-blue">
            {data.totalVisibleCount}
          </p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-gray-500">
            Overall Average Rating
          </p>
          {data.totalVisibleCount === 0 ? (
            <p className="mt-1 text-sm text-gray-500">No feedback yet</p>
          ) : data.overallAverageHidden || data.overallAverageRating === null ? (
            <p className="mt-1 text-xs text-gray-600">
              Hidden until at least {data.minCountForAverage} submissions are
              received to protect student anonymity.
            </p>
          ) : (
            <p className="mt-1 text-2xl font-bold text-electric-blue">
              ★ {data.overallAverageRating.toFixed(1)}{' '}
              <span className="text-sm font-normal text-gray-500">/ 5</span>
            </p>
          )}
        </Card>
      </div>

      {/* Grouped by Lab */}
      {data.labs.length === 0 ? (
        <Card className="mt-8">
          <p className="text-sm text-gray-500">
            No student feedback available yet for your labs.
          </p>
        </Card>
      ) : (
        <div className="mt-8 space-y-6">
          {data.labs.map((group) => (
            <Card key={group.labId}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-light pb-3 mb-4">
                <div>
                  <h2 className="text-lg font-bold text-deep-blue">
                    {group.labName}
                  </h2>
                  <p className="text-xs text-gray-500">
                    {group.count}{' '}
                    {group.count === 1 ? 'submission' : 'submissions'}
                  </p>
                </div>
                {group.averageHidden || group.averageRating === null ? (
                  <Badge variant="info">
                    Average hidden (&lt; {data.minCountForAverage} responses)
                  </Badge>
                ) : (
                  <Badge variant="success">
                    ★ {group.averageRating.toFixed(1)} / 5
                  </Badge>
                )}
              </div>

              <div className="space-y-3">
                {group.entries.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lab border border-blue-light/80 bg-blue-light/20 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-amber-500">
                        {'★'.repeat(item.rating)}
                        {'☆'.repeat(5 - item.rating)} ({item.rating}/5)
                      </span>
                      <span className="text-xs text-gray-500">
                        {item.weekLabel}
                      </span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-deep-blue">
                      {item.comment}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
