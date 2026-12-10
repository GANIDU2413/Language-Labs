'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import Input from '@/components/ui/Input'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'

interface ZoomSessionItem {
  sessionNumber: number
  weekNumber: number
  dateYmd: string
  startAtMillis: number
  endAtMillis: number
  zoomUrl: string | null
  note: string | null
  version: number
  updatedAtMillis: number | null
  updatedByName: string | null
}

interface ZoomLabItem {
  id: string
  name: string
  schedule: string
  status: string
  needsScheduleReview: boolean
  sessions: ZoomSessionItem[]
}

function ZoomLinksContent() {
  const labParam = useSearchParams().get('lab') ?? ''
  const [labs, setLabs] = useState<ZoomLabItem[] | null>(null)
  const [selectedLabId, setSelectedLabId] = useState(labParam)
  const [sessionDate, setSessionDate] = useState('')
  const [zoomUrl, setZoomUrl] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [fetchError, setFetchError] = useState('')

  const loadZoomLinks = useCallback(async () => {
    try {
      const res = await apiFetch<{ labs: ZoomLabItem[] }>(
        '/api/mentor/zoom-links'
      )
      setFetchError('')
      setLabs(res.labs)
      if (!selectedLabId && res.labs.length > 0) {
        setSelectedLabId(res.labs[0].id)
      }
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Failed to load Zoom links.'
      )
    }
  }, [selectedLabId])

  useEffect(() => {
    void Promise.resolve().then(() => loadZoomLinks())
  }, [loadZoomLinks])

  const selectedLab = labs?.find((l) => l.id === selectedLabId) ?? null

  function pickSession(s: ZoomSessionItem) {
    setSessionDate(s.dateYmd)
    setZoomUrl(s.zoomUrl ?? '')
    setNote(s.note ?? '')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function saveZoomLink(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedLabId || !sessionDate || !zoomUrl.trim()) {
      toast.error('Select a lab, session date, and valid Zoom URL.')
      return
    }
    setSaving(true)
    try {
      await apiFetch('/api/mentor/zoom-links', {
        method: 'PUT',
        body: JSON.stringify({
          labId: selectedLabId,
          sessionDate,
          zoomUrl: zoomUrl.trim(),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      })
      toast.success('Zoom link saved — students will see the update.')
      setZoomUrl('')
      setNote('')
      await loadZoomLinks()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not save Zoom link.'
      )
    } finally {
      setSaving(false)
    }
  }

  if (fetchError) {
    return <ErrorState message={fetchError} onRetry={loadZoomLinks} />
  }

  if (!labs) {
    return (
      <div className="flex justify-center py-20">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  return (
    <div className="mt-6 space-y-6">
      {/* Add / Edit Form */}
      <Card className="max-w-2xl">
        <h2 className="font-bold text-deep-blue">Add or Edit Session Zoom Link</h2>
        <form onSubmit={saveZoomLink} className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="zoomLab" className="text-sm font-medium text-deep-blue">
              Lab
            </label>
            <select
              id="zoomLab"
              value={selectedLabId}
              onChange={(e) => {
                setSelectedLabId(e.target.value)
                setSessionDate('')
                setZoomUrl('')
                setNote('')
              }}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
            >
              <option value="">Select a lab…</option>
              {labs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="zoomDate"
              className="text-sm font-medium text-deep-blue"
            >
              Session Date
            </label>
            {selectedLab && selectedLab.sessions.length > 0 ? (
              <select
                id="zoomDate"
                value={sessionDate}
                onChange={(e) => {
                  const ymd = e.target.value
                  setSessionDate(ymd)
                  const match = selectedLab.sessions.find((s) => s.dateYmd === ymd)
                  setZoomUrl(match?.zoomUrl ?? '')
                  setNote(match?.note ?? '')
                }}
                className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
              >
                <option value="">Pick a scheduled session…</option>
                {selectedLab.sessions.map((s) => (
                  <option key={s.dateYmd} value={s.dateYmd}>
                    {s.dateYmd} — Session {s.sessionNumber} (Week {s.weekNumber})
                    {s.zoomUrl ? ' ✓' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="zoomDate"
                type="date"
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
              />
            )}
          </div>

          <Input
            label="Zoom Meeting URL"
            name="zoomUrl"
            type="url"
            placeholder="https://zoom.us/j/..."
            value={zoomUrl}
            onChange={(e) => setZoomUrl(e.target.value)}
            required
          />

          <Input
            label="Optional Note for Students"
            name="note"
            placeholder="e.g. Join 5 minutes early for speaking warm-up"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <Button type="submit" loading={saving}>
            Save Zoom Link
          </Button>
        </form>
      </Card>

      {/* Sessions list for selected lab */}
      {selectedLab && (
        <Card className="max-w-4xl">
          <h2 className="font-bold text-deep-blue">
            Sessions for {selectedLab.name}
          </h2>
          {selectedLab.needsScheduleReview ? (
            <p className="mt-3 text-sm text-amber-800">
              ⚠️ This lab&apos;s schedule needs review by the Founder. You can still enter a specific date above.
            </p>
          ) : selectedLab.sessions.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">No sessions found.</p>
          ) : (
            <ul className="mt-4 divide-y divide-blue-light">
              {selectedLab.sessions.map((s) => (
                <li
                  key={s.dateYmd}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-deep-blue">
                        {s.dateYmd} · Session {s.sessionNumber} (Week{' '}
                        {s.weekNumber})
                      </span>
                      {s.zoomUrl ? (
                        <Badge variant="success">Link added (v{s.version})</Badge>
                      ) : (
                        <Badge variant="warning">No link</Badge>
                      )}
                    </div>
                    {s.zoomUrl && (
                      <a
                        href={s.zoomUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 block truncate text-xs text-electric-blue hover:underline"
                      >
                        {s.zoomUrl}
                      </a>
                    )}
                    {s.note && (
                      <p className="mt-0.5 text-xs text-gray-500">{s.note}</p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => pickSession(s)}
                  >
                    {s.zoomUrl ? 'Edit Link' : '+ Add Link'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  )
}

export default function MentorZoomLinksPage() {
  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Zoom Links 📹</h1>
      <p className="mt-1 text-sm text-gray-500">
        Add or update Zoom meeting links for specific session dates.
      </p>
      <Suspense
        fallback={
          <div className="flex justify-center py-20">
            <LoadingSpinner size="lg" />
          </div>
        }
      >
        <ZoomLinksContent />
      </Suspense>
    </div>
  )
}
