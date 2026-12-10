'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { apiFetch } from '@/lib/apiClient'
import { deleteDocument, getCollection, queryCollection, updateDocument } from '@/lib/firestore'
import {
  formatScheduleDisplay,
  isValid24HourTime,
  resolveLabSchedule,
  timeToMinutes,
} from '@/lib/schedule'
import { formatDate } from '@/lib/utils'
import StructuredScheduleField from '@/components/admin/StructuredScheduleField'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { CardGridSkeleton } from '@/components/ui/Skeleton'
import { toast } from '@/hooks/useToast'
import type { Booking, Lab, LabStatus, LabType, UnifiedMentor, Weekday } from '@/types'

const tabs: { value: LabStatus; label: string }[] = [
  { value: 'notStarted', label: 'Not Started' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
]

function enrolledCount(lab: Lab): number {
  return lab.seats?.filter((s) => s.status !== 'available').length ?? 0
}

function LabsContent() {
  const tabParam = useSearchParams().get('tab')
  const [tab, setTab] = useState<LabStatus>(
    tabs.some((t) => t.value === tabParam) ? (tabParam as LabStatus) : 'notStarted'
  )
  const [labs, setLabs] = useState<Lab[] | null>(null)
  const [labTypes, setLabTypes] = useState<LabType[]>([])
  const [mentors, setMentors] = useState<UnifiedMentor[]>([])
  const [editingTypeLab, setEditingTypeLab] = useState<Lab | null>(null)
  const [selectedTypeId, setSelectedTypeId] = useState('')
  const [selectedMentorId, setSelectedMentorId] = useState('')
  const [scheduleDays, setScheduleDays] = useState<Weekday[]>([])
  const [scheduleStartTime, setScheduleStartTime] = useState('')
  const [scheduleEndTime, setScheduleEndTime] = useState('')
  const [scheduleNeedsReview, setScheduleNeedsReview] = useState(false)
  const [confirmTypeChange, setConfirmTypeChange] = useState(false)
  const [typeEditBusy, setTypeEditBusy] = useState(false)
  const [typeEditError, setTypeEditError] = useState('')
  const [deleting, setDeleting] = useState<Lab | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    Promise.all([
      getCollection<Lab>('labs'),
      getCollection<LabType>('labTypes'),
      apiFetch<{ directory: UnifiedMentor[] }>('/api/admin/mentors').catch(() => ({
        directory: [] as UnifiedMentor[],
      })),
    ])
      .then(([allLabs, allTypes, mentorData]) => {
        setLabs(
          allLabs.sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis())
        )
        setLabTypes(allTypes.sort((a, b) => a.name.localeCompare(b.name)))
        setMentors(mentorData.directory ?? [])
      })
      .catch(() => setLabs([]))
  }, [])

  const labTypeNameById = Object.fromEntries(labTypes.map((t) => [t.id, t.name]))
  const mentorById = Object.fromEntries(mentors.map((m) => [m.uid, m]))

  function openEditLabType(lab: Lab) {
    const resolved = resolveLabSchedule(lab)
    setEditingTypeLab(lab)
    setSelectedTypeId(lab.labTypeId ?? '')
    setSelectedMentorId(lab.mentorId ?? '')
    setScheduleDays(resolved.schedule?.daysOfWeek ?? [])
    setScheduleStartTime(resolved.schedule?.startTime ?? '')
    setScheduleEndTime(resolved.schedule?.endTime ?? '')
    setScheduleNeedsReview(resolved.needsReview)
    setConfirmTypeChange(false)
    setTypeEditError('')
  }

  async function saveLabTypeEdit() {
    if (!editingTypeLab) return
    if (!selectedTypeId) {
      setTypeEditError('Please select a Lab Type.')
      return
    }
    if (scheduleDays.length === 0) {
      setTypeEditError('Please select at least one session weekday.')
      return
    }
    if (!isValid24HourTime(scheduleStartTime) || !isValid24HourTime(scheduleEndTime)) {
      setTypeEditError('Please enter valid start and end times.')
      return
    }
    if (timeToMinutes(scheduleStartTime) >= timeToMinutes(scheduleEndTime)) {
      setTypeEditError('End time must be after start time.')
      return
    }
    const students = enrolledCount(editingTypeLab)
    if (
      students > 0 &&
      selectedTypeId !== (editingTypeLab.labTypeId ?? '') &&
      !confirmTypeChange
    ) {
      setConfirmTypeChange(true)
      return
    }

    setTypeEditBusy(true)
    setTypeEditError('')
    try {
      await apiFetch(`/api/admin/labs/${editingTypeLab.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          labTypeId: selectedTypeId,
          mentorId: selectedMentorId ? selectedMentorId : null,
          scheduleDays,
          scheduleStartTime,
          scheduleEndTime,
        }),
      })
      const nextSchedule = formatScheduleDisplay({
        daysOfWeek: scheduleDays,
        startTime: scheduleStartTime,
        endTime: scheduleEndTime,
      })
      setLabs((current) =>
        current?.map((l) =>
          l.id === editingTypeLab.id
            ? {
                ...l,
                labTypeId: selectedTypeId,
                mentorId: selectedMentorId || undefined,
                schedule: nextSchedule,
                scheduleDays,
                scheduleStartTime,
                scheduleEndTime,
                scheduleTimezone: 'Asia/Colombo',
              }
            : l
        ) ?? null
      )
      toast.success(`Updated settings for ${editingTypeLab.name}.`)
      setEditingTypeLab(null)
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not update lab. Please try again.'
      setTypeEditError(msg)
    } finally {
      setTypeEditBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      // Business rule: never delete a lab that has any bookings
      const bookings = await queryCollection<Booking>(
        'bookings',
        'labId',
        '==',
        deleting.id
      )
      if (bookings.length > 0) {
        setDeleteError(
          `Cannot delete — ${bookings.length} booking${bookings.length === 1 ? '' : 's'} exist for this lab.`
        )
        return
      }
      await deleteDocument('labs', deleting.id)
      setLabs((current) => current?.filter((l) => l.id !== deleting.id) ?? null)
      setDeleting(null)
    } catch {
      setDeleteError('Delete failed. Please try again.')
    } finally {
      setDeleteBusy(false)
    }
  }

  const [actionBusyId, setActionBusyId] = useState<string | null>(null)

  async function handleStartLab(lab: Lab) {
    setActionBusyId(lab.id)
    try {
      await updateDocument<Lab>('labs', lab.id, {
        status: 'ongoing',
        currentWeek: lab.currentWeek ?? 1,
      })
      setLabs((current) =>
        current?.map((l) =>
          l.id === lab.id ? { ...l, status: 'ongoing' as const } : l
        ) ?? null
      )
      setTab('ongoing')
      toast.success(`${lab.name} has started and moved to Ongoing Labs! ⚗️`)
    } catch {
      toast.error('Could not start the lab. Please try again.')
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleCompleteLab(lab: Lab) {
    setActionBusyId(lab.id)
    try {
      await updateDocument<Lab>('labs', lab.id, {
        status: 'completed',
        weekCompleted: 8,
        currentWeek: 8,
      })
      setLabs((current) =>
        current?.map((l) =>
          l.id === lab.id
            ? { ...l, status: 'completed' as const, weekCompleted: 8 }
            : l
        ) ?? null
      )
      setTab('completed')
      toast.success(
        `${lab.name} marked as Completed! Certificates are unlocked. 🎓`
      )
    } catch {
      toast.error('Could not complete the lab. Please try again.')
    } finally {
      setActionBusyId(null)
    }
  }

  if (!labs) {
    return (
      <div className="mt-6">
        <CardGridSkeleton
          count={4}
          cardClassName="h-44"
          gridClassName="grid-cols-1 lg:grid-cols-2"
        />
      </div>
    )
  }

  const visible = labs.filter((lab) => lab.status === tab)

  return (
    <>
      {/* Tabs */}
      <div className="mt-6 flex gap-2">
        {tabs.map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`rounded-lab px-4 py-2 text-sm font-semibold transition-colors ${
              tab === t.value
                ? 'bg-electric-blue text-lab-white'
                : 'bg-lab-white text-gray-600 hover:bg-blue-light'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Lab cards */}
      {visible.length === 0 ? (
        <p className="mt-12 text-center text-gray-500">
          No {tabs.find((t) => t.value === tab)?.label.toLowerCase()} labs.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visible.map((lab) => {
            const students = enrolledCount(lab)
            const canDelete = lab.status === 'completed'
            const typeName = lab.labTypeId ? labTypeNameById[lab.labTypeId] : null
            return (
              <Card key={lab.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-deep-blue">
                      {lab.name}
                    </h2>
                    <Badge variant={typeName ? 'info' : 'warning'}>
                      {typeName ?? 'Unassigned Type'}
                    </Badge>
                    <Badge variant={lab.mentorId && mentorById[lab.mentorId] ? 'success' : 'warning'}>
                      {lab.mentorId && mentorById[lab.mentorId]
                        ? `🧑‍🏫 ${mentorById[lab.mentorId].name}${mentorById[lab.mentorId].isFounder ? ' (Founder)' : ''}`
                        : 'No mentor assigned'}
                    </Badge>
                    {resolveLabSchedule(lab).needsReview && (
                      <Badge variant="warning">⚠️ Schedule needs review</Badge>
                    )}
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
                    {tabs.find((t) => t.value === lab.status)?.label}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-col gap-1 text-sm text-gray-600">
                  <p>📅 Starts {formatDate(lab.startDate.toDate())}</p>
                  {lab.duration && <p>⏱️ {lab.duration}</p>}
                  <p>🕕 {lab.schedule}</p>
                  <p className="font-semibold text-deep-blue">
                    👥 {students} / 6 students
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {lab.status === 'notStarted' && students >= 1 && (
                    <Button
                      size="sm"
                      loading={actionBusyId === lab.id}
                      onClick={() => handleStartLab(lab)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm"
                    >
                      Start Lab 🚀
                    </Button>
                  )}
                  {lab.status === 'ongoing' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={actionBusyId === lab.id}
                      onClick={() => handleCompleteLab(lab)}
                      className="border-green-300 text-green-700 bg-green-50 hover:bg-green-100"
                    >
                      🎓 Complete Lab
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditLabType(lab)}
                  >
                    🏷️ {resolveLabSchedule(lab).needsReview ? 'Fix Schedule & Settings' : 'Edit Type, Mentor & Schedule'}
                  </Button>
                  {canDelete && (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setDeleteError('')
                        setDeleting(lab)
                      }}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Edit Lab Type & Schedule dialog */}
      {editingTypeLab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-lg max-h-[90vh] overflow-y-auto text-left">
            <h3 className="text-lg font-bold text-deep-blue">
              🏷️ Update Lab Type & Schedule — {editingTypeLab.name}
            </h3>
            <p className="mt-1 text-xs text-gray-500">
              Select the Lab Type and structured schedule for this lab batch.
            </p>

            <div className="mt-4 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="labTypeSelect" className="text-sm font-medium text-deep-blue">
                  Lab Type <span className="text-seat-reserved">*</span>
                </label>
                <select
                  id="labTypeSelect"
                  value={selectedTypeId}
                  onChange={(e) => {
                    setSelectedTypeId(e.target.value)
                    setConfirmTypeChange(false)
                    setTypeEditError('')
                  }}
                  className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
                >
                  <option value="">Select a Lab Type…</option>
                  {labTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="labMentorSelect" className="text-sm font-medium text-deep-blue">
                  Mentor
                </label>
                <select
                  id="labMentorSelect"
                  value={selectedMentorId}
                  onChange={(e) => {
                    setSelectedMentorId(e.target.value)
                    setTypeEditError('')
                  }}
                  className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
                >
                  <option value="">No mentor assigned</option>
                  {mentors
                    .filter((m) => m.active || m.uid === selectedMentorId)
                    .map((m) => (
                      <option
                        key={m.uid}
                        value={m.uid}
                        disabled={!m.active && m.uid !== selectedMentorId}
                      >
                        {m.name}
                        {m.isFounder ? ' (Founder)' : ''}
                        {!m.active ? ' (Deactivated)' : ''}
                      </option>
                    ))}
                </select>
              </div>

              <StructuredScheduleField
                days={scheduleDays}
                startTime={scheduleStartTime}
                endTime={scheduleEndTime}
                legacySchedule={editingTypeLab.schedule}
                needsReview={scheduleNeedsReview}
                onChange={({ days, startTime, endTime }) => {
                  setScheduleDays(days)
                  setScheduleStartTime(startTime)
                  setScheduleEndTime(endTime)
                  setTypeEditError('')
                }}
              />
            </div>

            {confirmTypeChange && (
              <div className="mt-4 rounded-lab border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-bold">⚠️ Enrolled Students Warning</p>
                <p className="mt-1">
                  This lab has {enrolledCount(editingTypeLab)} enrolled student(s). Changing the Lab Type will change which lab-session resources are visible to them. Click <strong>Confirm Change</strong> to proceed.
                </p>
              </div>
            )}

            {typeEditError && (
              <p className="mt-3 rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
                {typeEditError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <Button
                variant="ghost"
                onClick={() => setEditingTypeLab(null)}
                disabled={typeEditBusy}
              >
                Cancel
              </Button>
              <Button
                loading={typeEditBusy}
                onClick={saveLabTypeEdit}
              >
                {confirmTypeChange ? 'Confirm Change' : 'Save Lab Type'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Delete confirmation dialog */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-sm text-center">
            <p className="text-3xl">🗑️</p>
            <h3 className="mt-2 font-bold text-deep-blue">
              Delete {deleting.name}?
            </h3>
            <p className="mt-2 text-sm text-gray-500">
              This permanently removes the lab. This action cannot be undone.
            </p>
            {deleteError && (
              <p className="mt-3 rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
                {deleteError}
              </p>
            )}
            <div className="mt-5 flex justify-center gap-3">
              <Button
                variant="ghost"
                onClick={() => setDeleting(null)}
                disabled={deleteBusy}
              >
                Cancel
              </Button>
              <Button variant="danger" loading={deleteBusy} onClick={confirmDelete}>
                Yes, Delete
              </Button>
            </div>
          </Card>
        </div>
      )}
    </>
  )
}

export default function AdminLabsPage() {
  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Labs</h1>
      <p className="mt-1 text-sm text-gray-500">
        All lab batches by status.
      </p>
      <Suspense
        fallback={
          <div className="flex justify-center py-20">
            <LoadingSpinner size="lg" />
          </div>
        }
      >
        <LabsContent />
      </Suspense>
    </div>
  )
}
