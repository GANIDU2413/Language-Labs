'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { apiFetch } from '@/lib/apiClient'
import { COURSE_MODULES, formatDate, getWhatsAppLink } from '@/lib/utils'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { Skeleton, TableSkeleton } from '@/components/ui/Skeleton'
import { toast } from '@/hooks/useToast'

interface AccessibleLabMeta {
  id: string
  name: string
  schedule: string
  status: string
  weekCompleted: number
  currentWeek: number
  modulesCompleted: string[]
  isSubstituteOnly: boolean
  allowedSessionNumbers: number[]
}

interface StudentRow {
  studentId: string
  name: string
  phone?: string
  present: boolean
}

interface AttendanceHistoryItem {
  id: string
  studentId: string
  sessionNumber: number
  weekNumber: number
  present: boolean
  dateMillis: number
}

function MentorAttendanceContent() {
  const searchParams = useSearchParams()
  const labParam = searchParams.get('lab') ?? ''
  const sessionParam = Number(searchParams.get('session') ?? '1')

  const [labs, setLabs] = useState<AccessibleLabMeta[] | null>(null)
  const [labId, setLabId] = useState(labParam)
  const [session, setSession] = useState(
    Number.isInteger(sessionParam) && sessionParam >= 1 && sessionParam <= 16
      ? sessionParam
      : 1
  )
  const [selectedLab, setSelectedLab] = useState<AccessibleLabMeta | null>(null)
  const [rows, setRows] = useState<StudentRow[]>([])
  const [history, setHistory] = useState<AttendanceHistoryItem[]>([])
  const [loadingRows, setLoadingRows] = useState(false)
  const [saving, setSaving] = useState(false)
  const [weekBusy, setWeekBusy] = useState(false)
  const [fetchError, setFetchError] = useState('')

  const week = Math.ceil(session / 2)

  const loadLabList = useCallback(async () => {
    try {
      const res = await apiFetch<{ labs: AccessibleLabMeta[] }>(
        '/api/mentor/attendance'
      )
      setFetchError('')
      setLabs(res.labs)
      if (!labId && res.labs.length === 1) {
        setLabId(res.labs[0].id)
      }
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : 'Failed to load labs.'
      )
    }
  }, [labId])

  useEffect(() => {
    void Promise.resolve().then(() => loadLabList())
  }, [loadLabList])

  const loadSessionAttendance = useCallback(
    async (targetLabId: string, targetSession: number) => {
      if (!targetLabId) return
      try {
        const res = await apiFetch<{
          labs: AccessibleLabMeta[]
          lab: AccessibleLabMeta
          session: number
          rows: StudentRow[]
          history: AttendanceHistoryItem[]
        }>(
          `/api/mentor/attendance?labId=${encodeURIComponent(targetLabId)}&session=${targetSession}`
        )
        setFetchError('')
        setLabs(res.labs)
        setSelectedLab(res.lab)
        if (res.session !== targetSession) {
          setSession(res.session)
        }
        setRows(res.rows)
        setHistory(res.history)
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : 'Could not load attendance for this session.'
        )
      } finally {
        setLoadingRows(false)
      }
    },
    []
  )

  useEffect(() => {
    if (!labId) return
    void Promise.resolve().then(() => {
      setLoadingRows(true)
      return loadSessionAttendance(labId, session)
    })
  }, [labId, session, loadSessionAttendance])

  async function saveAttendance() {
    if (!labId) return
    setSaving(true)
    try {
      await apiFetch('/api/mentor/attendance', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_attendance',
          labId,
          sessionNumber: session,
          rows: rows.map((r) => ({ studentId: r.studentId, present: r.present })),
        }),
      })
      toast.success(`Session ${session} attendance saved.`)
      await loadSessionAttendance(labId, session)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed.')
    } finally {
      setSaving(false)
    }
  }

  async function markWeekComplete() {
    if (!selectedLab) return
    setWeekBusy(true)
    try {
      const res = await apiFetch<{
        weekCompleted: number
        currentWeek: number
      }>('/api/mentor/attendance', {
        method: 'POST',
        body: JSON.stringify({
          action: 'mark_week_complete',
          labId: selectedLab.id,
          week,
        }),
      })
      setSelectedLab((prev) =>
        prev
          ? {
              ...prev,
              weekCompleted: res.weekCompleted,
              currentWeek: res.currentWeek,
            }
          : prev
      )
      toast.success(`Week ${week} marked as complete.`)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update week.'
      )
    } finally {
      setWeekBusy(false)
    }
  }

  async function toggleModule(mod: string) {
    if (!selectedLab) return
    try {
      const res = await apiFetch<{ modulesCompleted: string[] }>(
        '/api/mentor/attendance',
        {
          method: 'POST',
          body: JSON.stringify({
            action: 'toggle_module',
            labId: selectedLab.id,
            module: mod,
          }),
        }
      )
      setSelectedLab((prev) =>
        prev ? { ...prev, modulesCompleted: res.modulesCompleted } : prev
      )
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update module.'
      )
    }
  }

  if (fetchError) {
    return <ErrorState message={fetchError} onRetry={loadLabList} />
  }

  if (!labs) {
    return (
      <div className="mt-6 flex flex-col gap-6">
        <Skeleton className="h-24" />
        <TableSkeleton rows={6} />
      </div>
    )
  }

  const allowedSessions =
    labs.find((l) => l.id === labId)?.allowedSessionNumbers ??
    Array.from({ length: 16 }, (_, i) => i + 1)

  const sessionsInHistory = [...new Set(history.map((a) => a.sessionNumber))]

  return (
    <>
      <Card className="mt-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="lab" className="text-sm font-medium text-deep-blue">
              Lab
            </label>
            <select
              id="lab"
              value={labId}
              onChange={(e) => {
                const nextLabId = e.target.value
                setLabId(nextLabId)
                const meta = labs.find((l) => l.id === nextLabId)
                if (meta && !meta.allowedSessionNumbers.includes(session)) {
                  setSession(meta.allowedSessionNumbers[0] ?? 1)
                }
              }}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
            >
              <option value="">Select an ongoing lab…</option>
              {labs.map((lab) => (
                <option key={lab.id} value={lab.id}>
                  {lab.name}
                  {lab.isSubstituteOnly ? ' (Substitute session)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="session"
              className="text-sm font-medium text-deep-blue"
            >
              Session
            </label>
            <select
              id="session"
              value={session}
              onChange={(e) => setSession(Number(e.target.value))}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
            >
              {allowedSessions.map((num) => (
                <option key={num} value={num}>
                  Session {num} (Week {Math.ceil(num / 2)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {!labId ? (
        <p className="mt-10 text-center text-gray-500">
          {labs.length === 0
            ? 'No ongoing labs assigned to you right now.'
            : 'Select a lab to mark attendance.'}
        </p>
      ) : loadingRows ? (
        <div className="flex justify-center py-16">
          <LoadingSpinner size="md" />
        </div>
      ) : (
        <>
          <Card className="mt-6">
            <h2 className="font-bold text-deep-blue">
              Session {session} · Week {week}
            </h2>
            {rows.length === 0 ? (
              <p className="mt-3 text-sm text-gray-400">
                No confirmed students in this lab yet.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col divide-y divide-blue-light">
                {rows.map((row) => (
                  <li
                    key={row.studentId}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <span className="font-medium text-deep-blue">
                      {row.name}
                    </span>
                    <span className="flex items-center gap-3">
                      {row.phone && (
                        <a
                          href={getWhatsAppLink(
                            row.phone,
                            `Hi ${row.name}! This is Language Labs.`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Contact on WhatsApp"
                          className="text-xl"
                        >
                          💬
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setRows((current) =>
                            current.map((r) =>
                              r.studentId === row.studentId
                                ? { ...r, present: !r.present }
                                : r
                            )
                          )
                        }
                        aria-label={`${row.name}: ${row.present ? 'present' : 'absent'} — tap to toggle`}
                        className={`flex h-10 w-10 items-center justify-center rounded-full text-lg font-bold text-lab-white transition-colors ${
                          row.present ? 'bg-green-500' : 'bg-seat-reserved'
                        }`}
                      >
                        {row.present ? '✓' : '✗'}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Button
                loading={saving}
                onClick={saveAttendance}
                disabled={rows.length === 0}
              >
                Save Attendance
              </Button>
              {selectedLab && !selectedLab.isSubstituteOnly && (
                <Button
                  variant="secondary"
                  loading={weekBusy}
                  onClick={markWeekComplete}
                  disabled={(selectedLab.weekCompleted ?? 0) >= week}
                >
                  {(selectedLab.weekCompleted ?? 0) >= week
                    ? `Week ${week} already complete ✓`
                    : `Mark Week ${week} Progress as Complete`}
                </Button>
              )}
            </div>
          </Card>

          {selectedLab && !selectedLab.isSubstituteOnly && (
            <Card className="mt-6">
              <h2 className="font-bold text-deep-blue">Module Completion 🧬</h2>
              <p className="mt-1 text-sm text-gray-500">
                Toggle the modules this lab has covered.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {COURSE_MODULES.map((mod) => {
                  const done = (selectedLab.modulesCompleted ?? []).includes(mod)
                  return (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => toggleModule(mod)}
                      className={`rounded-lab border p-3 text-center text-sm font-medium transition-colors ${
                        done
                          ? 'border-green-300 bg-green-50 text-green-700'
                          : 'border-blue-light bg-lab-white text-gray-500 hover:border-electric-blue/50'
                      }`}
                    >
                      {done ? '✅' : '⬜'} {mod}
                    </button>
                  )
                })}
              </div>
            </Card>
          )}

          <Card className="mt-6">
            <h2 className="font-bold text-deep-blue">Attendance History</h2>
            {sessionsInHistory.length === 0 ? (
              <p className="mt-3 text-sm text-gray-400">
                No attendance recorded for this lab yet.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col divide-y divide-blue-light">
                {sessionsInHistory.map((s) => {
                  const records = history.filter((a) => a.sessionNumber === s)
                  const present = records.filter((a) => a.present).length
                  return (
                    <li
                      key={s}
                      className="flex items-center justify-between py-2.5 text-sm"
                    >
                      <span className="font-medium text-deep-blue">
                        Session {s}{' '}
                        <span className="text-xs text-gray-400">
                          · Week {Math.ceil(s / 2)} ·{' '}
                          {formatDate(new Date(records[0].dateMillis))}
                        </span>
                      </span>
                      <span
                        className={`font-semibold ${
                          present === records.length
                            ? 'text-green-600'
                            : 'text-gray-600'
                        }`}
                      >
                        {present} / {records.length} present
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  )
}

export default function MentorAttendancePage() {
  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">
        Student Attendance 📋
      </h1>
      <p className="mt-1 text-sm text-gray-500">
        Mark student attendance and weekly progress for your assigned labs.
      </p>
      <Suspense
        fallback={
          <div className="flex justify-center py-20">
            <LoadingSpinner size="lg" />
          </div>
        }
      >
        <MentorAttendanceContent />
      </Suspense>
    </div>
  )
}
