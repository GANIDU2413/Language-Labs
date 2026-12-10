import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import {
  findMentorScheduleConflict,
  formatScheduleDisplay,
  isValid24HourTime,
  LAB_TIMEZONE,
  MENTOR_LAB_MIN_START_GAP_WEEKS,
  sortWeekdays,
  timeToMinutes,
} from '@/lib/schedule'
import type { Lab, Seat, Weekday } from '@/types'

const createLabSchema = z
  .object({
    name: z.string().trim().min(2, 'Lab name must be at least 2 characters'),
    labTypeId: z.string().trim().min(1, 'Lab Type is required'),
    mentorId: z.string().trim().min(1, 'Mentor is required'),
    duration: z.string().trim().min(2, 'Duration is required'),
    startDate: z.string().refine((v) => v && !Number.isNaN(Date.parse(v)), {
      message: 'Pick a valid start date',
    }),
    scheduleDays: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'Select at least one session weekday'),
    scheduleStartTime: z
      .string()
      .refine(isValid24HourTime, 'Enter a valid start time'),
    scheduleEndTime: z
      .string()
      .refine(isValid24HourTime, 'Enter a valid end time'),
    fee: z.number().positive('Fee must be a positive number').optional(),
  })
  .superRefine((data, ctx) => {
    if (
      timeToMinutes(data.scheduleStartTime) >=
      timeToMinutes(data.scheduleEndTime)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['scheduleEndTime'],
        message: 'End time must be after start time',
      })
    }
  })

const emptySeats: Seat[] = Array.from({ length: 6 }, (_, i) => ({
  seatNumber: i + 1,
  status: 'available',
}))

export async function POST(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = createLabSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid lab data' },
        { status: 400 }
      )
    }

    const [typeDoc, mentor, labsSnap] = await Promise.all([
      db.collection('labTypes').doc(parsed.data.labTypeId).get(),
      getUnifiedMentorById(db, parsed.data.mentorId),
      db.collection('labs').get(),
    ])

    if (!typeDoc.exists) {
      return NextResponse.json(
        { error: 'Selected Lab Type does not exist.' },
        { status: 400 }
      )
    }

    if (!mentor) {
      return NextResponse.json(
        { error: 'Selected mentor does not exist.' },
        { status: 400 }
      )
    }
    if (!mentor.active) {
      return NextResponse.json(
        { error: 'Deactivated mentors cannot be assigned to new labs.' },
        { status: 400 }
      )
    }

    const sortedDays = sortWeekdays(parsed.data.scheduleDays as Weekday[])
    const structuredSchedule = {
      daysOfWeek: sortedDays,
      startTime: parsed.data.scheduleStartTime,
      endTime: parsed.data.scheduleEndTime,
    }
    const startDateObj = new Date(parsed.data.startDate)
    const existingLabs = labsSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as Lab
    )

    const conflict = findMentorScheduleConflict(
      mentor.uid,
      {
        name: parsed.data.name,
        startDate: startDateObj,
        schedule: structuredSchedule,
      },
      existingLabs
    )

    if (conflict) {
      return NextResponse.json(
        {
          error: `Schedule conflict: ${mentor.name} is already assigned to "${conflict.conflictingLabName}" with an overlapping schedule within ${MENTOR_LAB_MIN_START_GAP_WEEKS} weeks.`,
          conflictingLabId: conflict.conflictingLabId,
          conflictingLabName: conflict.conflictingLabName,
        },
        { status: 409 }
      )
    }

    const displaySchedule = formatScheduleDisplay(structuredSchedule)

    const labData = {
      name: parsed.data.name,
      labTypeId: parsed.data.labTypeId,
      mentorId: mentor.uid,
      duration: parsed.data.duration,
      startDate: Timestamp.fromDate(startDateObj),
      schedule: displaySchedule,
      scheduleDays: sortedDays,
      scheduleStartTime: parsed.data.scheduleStartTime,
      scheduleEndTime: parsed.data.scheduleEndTime,
      scheduleTimezone: LAB_TIMEZONE,
      totalSessions: 16,
      currentWeek: 1,
      seats: emptySeats,
      status: 'notStarted',
      ...(parsed.data.fee !== undefined ? { fee: parsed.data.fee } : {}),
      createdAt: Timestamp.now(),
    }

    const ref = await db.collection('labs').add(labData)
    return NextResponse.json({ id: ref.id }, { status: 201 })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
