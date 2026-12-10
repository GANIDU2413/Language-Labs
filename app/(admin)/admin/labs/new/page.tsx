'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { apiFetch } from '@/lib/apiClient'
import { emailHeaderHtml } from '@/lib/emailHeader'
import { getCollection, updateDocument } from '@/lib/firestore'
import { isValid24HourTime, timeToMinutes } from '@/lib/schedule'
import StructuredScheduleField from '@/components/admin/StructuredScheduleField'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import { toast } from '@/hooks/useToast'
import type { LabType, UnifiedMentor, WaitingListEntry, Weekday } from '@/types'

const newLabSchema = z.object({
  labName: z.string().min(2, 'Lab name must be at least 2 characters'),
  labTypeId: z.string().min(1, 'Please choose a Lab Type'),
  mentorId: z.string().min(1, 'Please choose a Mentor'),
  duration: z.string().min(2, 'Duration is required'),
  startDate: z.string().refine((v) => v && !Number.isNaN(Date.parse(v)), {
    message: 'Pick a valid start date',
  }),
  fee: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.coerce.number().positive('Fee must be a positive number').optional()
  ),
})

// Input (raw form values) and output (after zod coercion) differ because of fee
type NewLabInput = z.input<typeof newLabSchema>
type NewLabForm = z.output<typeof newLabSchema>

function newLabEmailHtml(name: string, labName: string, link: string): string {
  return `
<div style="font-family:Arial,Helvetica,sans-serif;background:#E6F1FB;padding:24px;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;">
    ${emailHeaderHtml()}
    <div style="padding:28px;color:#0A1628;font-size:15px;line-height:1.6;">
      <p>Hi ${name},</p>
      <p>You're on our waiting list and a new lab just opened —
      <strong>${labName}</strong>! Seats are limited to 6 — click below to
      secure yours before they're gone!</p>
      <p style="text-align:center;margin:24px 0;">
        <a href="${link}" style="background:#1E90FF;color:#FFFFFF;text-decoration:none;padding:12px 28px;border-radius:12px;font-weight:bold;">Secure My Seat</a>
      </p>
      <p style="font-size:13px;color:#6B7280;">You received this because you joined the Language Labs waiting list.</p>
    </div>
  </div>
</div>`
}

export default function NewLabPage() {
  const [created, setCreated] = useState<{ name: string; notified: number } | null>(null)
  const [serverError, setServerError] = useState('')
  const [labTypes, setLabTypes] = useState<LabType[]>([])
  const [mentors, setMentors] = useState<UnifiedMentor[]>([])
  const [typesLoading, setTypesLoading] = useState(true)
  const [scheduleDays, setScheduleDays] = useState<Weekday[]>([2, 4])
  const [scheduleStartTime, setScheduleStartTime] = useState('18:00')
  const [scheduleEndTime, setScheduleEndTime] = useState('19:30')
  const [scheduleError, setScheduleError] = useState('')

  useEffect(() => {
    Promise.all([
      getCollection<LabType>('labTypes'),
      apiFetch<{ directory: UnifiedMentor[] }>('/api/admin/mentors').catch(() => ({
        directory: [] as UnifiedMentor[],
      })),
    ])
      .then(([types, mentorData]) => {
        setLabTypes(types.sort((a, b) => a.name.localeCompare(b.name)))
        setMentors((mentorData.directory ?? []).filter((m) => m.active))
      })
      .catch(() => {
        setLabTypes([])
        setMentors([])
      })
      .finally(() => setTypesLoading(false))
  }, [])

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<NewLabInput, unknown, NewLabForm>({
    resolver: zodResolver(newLabSchema),
    defaultValues: { labTypeId: '', mentorId: '' },
  })

  async function onSubmit(data: NewLabForm) {
    setServerError('')
    setScheduleError('')

    if (scheduleDays.length === 0) {
      setScheduleError('Select at least one session weekday.')
      return
    }
    if (!isValid24HourTime(scheduleStartTime) || !isValid24HourTime(scheduleEndTime)) {
      setScheduleError('Enter valid start and end times.')
      return
    }
    if (timeToMinutes(scheduleStartTime) >= timeToMinutes(scheduleEndTime)) {
      setScheduleError('End time must be after start time.')
      return
    }

    try {
      const { id: newLabId } = await apiFetch<{ id: string }>('/api/admin/labs', {
        method: 'POST',
        body: JSON.stringify({
          name: data.labName.trim(),
          labTypeId: data.labTypeId,
          mentorId: data.mentorId,
          duration: data.duration.trim(),
          startDate: data.startDate,
          scheduleDays,
          scheduleStartTime,
          scheduleEndTime,
          ...(data.fee !== undefined ? { fee: data.fee } : {}),
        }),
      })

      // Email everyone on the waiting list
      let notified = 0
      try {
        const waitingList = await getCollection<WaitingListEntry>('waitingList')
        const link = `${window.location.origin}/available-labs/${newLabId}`
        const results = await Promise.allSettled(
          waitingList.map((entry) =>
            fetch('/api/send-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: entry.email,
                subject: 'Great news! A new Language Lab just opened 🔬',
                html: newLabEmailHtml(
                  entry.fullName,
                  data.labName.trim(),
                  link
                ),
              }),
            }).then((res) => {
              if (!res.ok) throw new Error('send failed')
              return updateDocument<WaitingListEntry>(
                'waitingList',
                entry.id,
                { notified: true }
              )
            })
          )
        )
        notified = results.filter((r) => r.status === 'fulfilled').length
      } catch {
        // Lab is created either way — email failures are reported via count
      }

      setCreated({ name: data.labName.trim(), notified })
      reset({
        labName: '',
        labTypeId: '',
        mentorId: '',
        duration: '',
        startDate: '',
      })
      setScheduleDays([2, 4])
      setScheduleStartTime('18:00')
      setScheduleEndTime('19:30')
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not create the lab. Please try again.'
      setServerError(msg)
      toast.error(msg)
    }
  }

  if (created) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <Card className="text-center">
          <p className="text-4xl">🎉</p>
          <h1 className="mt-3 text-xl font-bold text-deep-blue">
            {created.name} is open for booking!
          </h1>
          <p className="mt-2 text-sm text-gray-500">
            {created.notified > 0
              ? `${created.notified} waiting-list student${created.notified === 1 ? ' was' : 's were'} notified by email.`
              : 'No waiting-list students to notify.'}
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Link href="/admin/labs?tab=notStarted">
              <Button className="w-full">View the Lab</Button>
            </Link>
            <Button variant="secondary" onClick={() => setCreated(null)}>
              Create Another Lab
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <h1 className="text-2xl font-bold text-deep-blue">New Lab Creation ➕</h1>
      <p className="mt-1 text-sm text-gray-500">
        Every lab opens with 6 empty desks, 16 sessions, week 1.
      </p>

      <Card className="mt-6">
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-col gap-4"
        >
          <Input
            label="Lab Name"
            name="labName"
            placeholder="LanguageLab1"
            required
            register={register('labName')}
            error={errors.labName?.message}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="labTypeId" className="text-sm font-medium text-deep-blue">
              Lab Type <span className="text-seat-reserved">*</span>
            </label>
            <select
              id="labTypeId"
              {...register('labTypeId')}
              disabled={typesLoading || labTypes.length === 0}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue disabled:bg-gray-50 disabled:text-gray-400"
            >
              <option value="">
                {typesLoading
                  ? 'Loading Lab Types…'
                  : labTypes.length === 0
                    ? 'No Lab Types available'
                    : 'Select a Lab Type…'}
              </option>
              {labTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.name}
                </option>
              ))}
            </select>
            {errors.labTypeId && (
              <p className="text-sm text-seat-reserved">
                {errors.labTypeId.message}
              </p>
            )}
            {!typesLoading && labTypes.length === 0 && (
              <p className="text-xs text-amber-700">
                Create at least one Lab Type first in{' '}
                <Link href="/admin/lab-types" className="font-semibold underline">
                  Lab Types
                </Link>
                .
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mentorId" className="text-sm font-medium text-deep-blue">
              Mentor <span className="text-seat-reserved">*</span>
            </label>
            <select
              id="mentorId"
              {...register('mentorId')}
              disabled={typesLoading || mentors.length === 0}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue disabled:bg-gray-50 disabled:text-gray-400"
            >
              <option value="">
                {typesLoading
                  ? 'Loading Mentors…'
                  : mentors.length === 0
                    ? 'No active mentors available'
                    : 'Select a Mentor…'}
              </option>
              {mentors.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.name}
                  {m.isFounder ? ' (Founder)' : ''}
                </option>
              ))}
            </select>
            {errors.mentorId && (
              <p className="text-sm text-seat-reserved">
                {errors.mentorId.message}
              </p>
            )}
          </div>
          <Input
            label="Time Duration"
            name="duration"
            placeholder="8 Weeks — Twice a Week — 16 Sessions"
            required
            register={register('duration')}
            error={errors.duration?.message}
          />
          <Input
            label="Start Date"
            name="startDate"
            type="date"
            required
            register={register('startDate')}
            error={errors.startDate?.message}
          />
          <StructuredScheduleField
            days={scheduleDays}
            startTime={scheduleStartTime}
            endTime={scheduleEndTime}
            onChange={({ days, startTime, endTime }) => {
              setScheduleDays(days)
              setScheduleStartTime(startTime)
              setScheduleEndTime(endTime)
              setScheduleError('')
            }}
            error={scheduleError}
          />
          <Input
            label="Lab Fee (Rs.)"
            name="fee"
            type="number"
            placeholder="15000"
            register={register('fee')}
            error={errors.fee?.message}
          />

          {serverError && (
            <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
              {serverError}
            </p>
          )}

          <Button type="submit" size="lg" loading={isSubmitting}>
            Create Lab & Notify Waiting List
          </Button>
        </form>
      </Card>
    </div>
  )
}
