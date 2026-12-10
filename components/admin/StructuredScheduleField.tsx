'use client'

import {
  formatScheduleDisplay,
  isValid24HourTime,
  sortWeekdays,
  timeToMinutes,
  WEEKDAY_OPTIONS,
} from '@/lib/schedule'
import type { Weekday } from '@/types'

interface StructuredScheduleFieldProps {
  days: Weekday[]
  startTime: string
  endTime: string
  legacySchedule?: string
  needsReview?: boolean
  onChange: (next: {
    days: Weekday[]
    startTime: string
    endTime: string
  }) => void
  error?: string
}

export default function StructuredScheduleField({
  days,
  startTime,
  endTime,
  legacySchedule,
  needsReview = false,
  onChange,
  error,
}: StructuredScheduleFieldProps) {
  function toggleDay(day: Weekday) {
    const exists = days.includes(day)
    const nextDays = exists
      ? days.filter((d) => d !== day)
      : sortWeekdays([...days, day])
    onChange({ days: nextDays, startTime, endTime })
  }

  const hasValidPreview =
    days.length > 0 &&
    isValid24HourTime(startTime) &&
    isValid24HourTime(endTime) &&
    timeToMinutes(startTime) < timeToMinutes(endTime)

  const previewText = hasValidPreview
    ? formatScheduleDisplay({
        daysOfWeek: days,
        startTime,
        endTime,
      })
    : null

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-deep-blue">
        Class Schedule <span className="text-seat-reserved">*</span>{' '}
        <span className="text-xs font-normal text-gray-400">
          (Asia/Colombo)
        </span>
      </label>

      {needsReview && legacySchedule && (
        <div className="rounded-lab border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-bold">⚠️ Schedule needs review</p>
          <p className="mt-0.5">
            Legacy schedule text <strong>“{legacySchedule}”</strong> could not be
            parsed automatically. Select the weekdays and times below.
          </p>
        </div>
      )}

      <div className="rounded-lab border border-gray-300 bg-lab-white p-3.5">
        <p className="text-xs font-medium text-gray-500">Session Days</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {WEEKDAY_OPTIONS.map((opt) => {
            const active = days.includes(opt.value)
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleDay(opt.value)}
                className={`rounded-lab border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-electric-blue bg-electric-blue text-lab-white'
                    : 'border-gray-200 bg-lab-white text-gray-600 hover:border-electric-blue/50'
                }`}
              >
                {opt.label.slice(0, 3)}
              </button>
            )
          })}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="scheduleStartTime"
              className="text-xs font-medium text-gray-500"
            >
              Start Time
            </label>
            <input
              id="scheduleStartTime"
              type="time"
              value={startTime}
              onChange={(e) =>
                onChange({ days, startTime: e.target.value, endTime })
              }
              className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-sm text-deep-blue outline-none focus:border-deep-blue"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label
              htmlFor="scheduleEndTime"
              className="text-xs font-medium text-gray-500"
            >
              End Time
            </label>
            <input
              id="scheduleEndTime"
              type="time"
              value={endTime}
              onChange={(e) =>
                onChange({ days, startTime, endTime: e.target.value })
              }
              className="rounded-lab border border-gray-300 bg-lab-white px-3 py-2 text-sm text-deep-blue outline-none focus:border-deep-blue"
            />
          </div>
        </div>

        {previewText && (
          <p className="mt-3 rounded-lab bg-blue-light/60 px-3 py-2 text-xs font-medium text-deep-blue">
            Display preview: <strong>{previewText}</strong>
          </p>
        )}
      </div>

      {error && <p className="text-sm text-seat-reserved">{error}</p>}
    </div>
  )
}
