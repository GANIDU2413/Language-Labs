import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { getUnifiedMentorById } from '@/lib/mentorDirectory'
import {
  findMentorScheduleConflict,
  formatScheduleDisplay,
  isValid24HourTime,
  LAB_TIMEZONE,
  MENTOR_LAB_MIN_START_GAP_WEEKS,
  resolveLabSchedule,
  sortWeekdays,
  timeToMinutes,
} from '@/lib/schedule'
import type { Lab, Weekday } from '@/types'

interface RouteContext {
  params: Promise<{ labId: string }>
}

const patchLabSchema = z.object({
  name: z.string().trim().min(2).optional(),
  labTypeId: z.string().trim().min(1).nullable().optional(),
  mentorId: z.string().trim().min(1).nullable().optional(),
  duration: z.string().trim().min(2).optional(),
  startDate: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid start date')
    .optional(),
  scheduleDays: z.array(z.number().int().min(0).max(6)).min(1).optional(),
  scheduleStartTime: z.string().refine(isValid24HourTime, 'Invalid start time').optional(),
  scheduleEndTime: z.string().refine(isValid24HourTime, 'Invalid end time').optional(),
  fee: z.number().positive('Fee must be a positive number').nullable().optional(),
})

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { labId } = await context.params
    if (!labId) {
      return NextResponse.json({ error: 'Missing labId' }, { status: 400 })
    }

    const labRef = db.collection('labs').doc(labId)
    const labSnap = await labRef.get()
    if (!labSnap.exists) {
      return NextResponse.json({ error: 'Lab not found.' }, { status: 404 })
    }

    const existingLab = { id: labSnap.id, ...(labSnap.data() as Omit<Lab, 'id'>) } as Lab

    const body = await request.json().catch(() => ({}))
    const parsed = patchLabSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid lab update data' },
        { status: 400 }
      )
    }

    const updatePayload: Record<string, unknown> = {}

    if (parsed.data.name !== undefined) {
      updatePayload.name = parsed.data.name
    }
    if (parsed.data.duration !== undefined) {
      updatePayload.duration = parsed.data.duration
    }

    const hasAnyStructuredSchedule =
      parsed.data.scheduleDays !== undefined ||
      parsed.data.scheduleStartTime !== undefined ||
      parsed.data.scheduleEndTime !== undefined

    let nextScheduleDays = existingLab.scheduleDays
    let nextScheduleStartTime = existingLab.scheduleStartTime
    let nextScheduleEndTime = existingLab.scheduleEndTime

    if (hasAnyStructuredSchedule) {
      if (
        !parsed.data.scheduleDays?.length ||
        !parsed.data.scheduleStartTime ||
        !parsed.data.scheduleEndTime
      ) {
        return NextResponse.json(
          {
            error:
              'Schedule days, start time, and end time must all be provided together.',
          },
          { status: 400 }
        )
      }
      if (
        timeToMinutes(parsed.data.scheduleStartTime) >=
        timeToMinutes(parsed.data.scheduleEndTime)
      ) {
        return NextResponse.json(
          { error: 'End time must be after start time.' },
          { status: 400 }
        )
      }
      const sortedDays = sortWeekdays(parsed.data.scheduleDays as Weekday[])
      nextScheduleDays = sortedDays
      nextScheduleStartTime = parsed.data.scheduleStartTime
      nextScheduleEndTime = parsed.data.scheduleEndTime
      updatePayload.scheduleDays = sortedDays
      updatePayload.scheduleStartTime = parsed.data.scheduleStartTime
      updatePayload.scheduleEndTime = parsed.data.scheduleEndTime
      updatePayload.scheduleTimezone = LAB_TIMEZONE
      updatePayload.schedule = formatScheduleDisplay({
        daysOfWeek: sortedDays,
        startTime: parsed.data.scheduleStartTime,
        endTime: parsed.data.scheduleEndTime,
      })
    }

    let nextStartDate = existingLab.startDate.toDate()
    if (parsed.data.startDate !== undefined) {
      const [y, m, d] = parsed.data.startDate.split('-').map(Number)
      const dateObj =
        y && m && d
          ? new Date(y, m - 1, d, 12, 0, 0)
          : new Date(parsed.data.startDate)
      nextStartDate = dateObj
      updatePayload.startDate = Timestamp.fromDate(dateObj)
    }

    if (parsed.data.fee !== undefined) {
      updatePayload.fee =
        parsed.data.fee === null ? FieldValue.delete() : parsed.data.fee
    }
    if (parsed.data.labTypeId !== undefined) {
      if (parsed.data.labTypeId === null) {
        updatePayload.labTypeId = FieldValue.delete()
      } else {
        const typeSnap = await db
          .collection('labTypes')
          .doc(parsed.data.labTypeId)
          .get()
        if (!typeSnap.exists) {
          return NextResponse.json(
            { error: 'Selected Lab Type does not exist.' },
            { status: 400 }
          )
        }
        updatePayload.labTypeId = parsed.data.labTypeId
      }
    }

    let effectiveMentorId: string | undefined = existingLab.mentorId
    if (parsed.data.mentorId !== undefined) {
      if (parsed.data.mentorId === null) {
        effectiveMentorId = undefined
        updatePayload.mentorId = FieldValue.delete()
      } else {
        effectiveMentorId = parsed.data.mentorId
        updatePayload.mentorId = parsed.data.mentorId
      }
    }

    // Validate mentor & conflict rule whenever mentorId, startDate, or schedule changes
    const mentorOrScheduleChanged =
      parsed.data.mentorId !== undefined ||
      parsed.data.startDate !== undefined ||
      hasAnyStructuredSchedule

    if (effectiveMentorId && mentorOrScheduleChanged) {
      const mentor = await getUnifiedMentorById(db, effectiveMentorId)
      if (!mentor) {
        return NextResponse.json(
          { error: 'Selected mentor does not exist.' },
          { status: 400 }
        )
      }
      if (
        parsed.data.mentorId !== undefined &&
        parsed.data.mentorId !== existingLab.mentorId &&
        !mentor.active
      ) {
        return NextResponse.json(
          { error: 'Deactivated mentors cannot be assigned to labs.' },
          { status: 400 }
        )
      }

      const resolved = resolveLabSchedule({
        schedule: (updatePayload.schedule as string) ?? existingLab.schedule,
        scheduleDays: nextScheduleDays,
        scheduleStartTime: nextScheduleStartTime,
        scheduleEndTime: nextScheduleEndTime,
      })

      if (!resolved.schedule) {
        return NextResponse.json(
          {
            error:
              'This lab’s schedule needs review before a mentor can be assigned. Please set the structured weekdays and times first.',
          },
          { status: 400 }
        )
      }

      const labsSnap = await db.collection('labs').get()
      const allLabs = labsSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as Lab
      )
      const conflict = findMentorScheduleConflict(
        effectiveMentorId,
        {
          id: labId,
          name: (updatePayload.name as string) ?? existingLab.name,
          startDate: nextStartDate,
          schedule: resolved.schedule,
        },
        allLabs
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
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { error: 'No fields provided to update.' },
        { status: 400 }
      )
    }

    await labRef.update(updatePayload)
    return NextResponse.json({
      success: true,
      ...(updatePayload.schedule ? { schedule: updatePayload.schedule } : {}),
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
