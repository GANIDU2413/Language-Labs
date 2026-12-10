'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FirebaseError } from 'firebase/app'
import { getCollection } from '@/lib/firestore'
import { partitionLabsByTestType } from '@/lib/labTypes'
import { formatDate } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import ErrorState from '@/components/ui/ErrorState'
import { CardGridSkeleton } from '@/components/ui/Skeleton'
import { useToast } from '@/hooks/useToast'
import type { Lab, LabType } from '@/types'

const WAITING_LIST_LIMIT = 12
const TOTAL_SEATS = 6

const waitingListSchema = z.object({
  fullName: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.email('Enter a valid email address'),
  phone: z
    .string()
    .regex(
      /^(?:\+94|0)7\d{8}$/,
      'Enter a valid Sri Lankan WhatsApp number (e.g. 0771234567)'
    ),
})

type WaitingListForm = z.infer<typeof waitingListSchema>

function seatsAvailable(lab: Lab): number {
  if (!lab.seats?.length) return TOTAL_SEATS
  return lab.seats.filter((seat) => seat.status === 'available').length
}

type LoadErrorCategory = 'permission' | 'missing_index' | 'network' | 'unknown'

function classifyLoadError(err: unknown): {
  category: LoadErrorCategory
  userMessage: string
} {
  const code =
    err instanceof FirebaseError
      ? err.code.toLowerCase()
      : String((err as { code?: unknown })?.code ?? '').toLowerCase()
  const message =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()

  if (code.includes('permission-denied') || message.includes('permission')) {
    return {
      category: 'permission',
      userMessage:
        'We do not have permission to view labs right now. Please refresh or contact support.',
    }
  }
  if (code.includes('failed-precondition') || message.includes('index')) {
    return {
      category: 'missing_index',
      userMessage:
        'Labs are temporarily unavailable while data indexes are updating. Please try again shortly.',
    }
  }
  if (
    code.includes('unavailable') ||
    code.includes('network') ||
    message.includes('network') ||
    message.includes('failed to fetch') ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  ) {
    return {
      category: 'network',
      userMessage:
        "We couldn't load this right now. Please check your connection.",
    }
  }
  return {
    category: 'unknown',
    userMessage:
      'Something unexpected happened while loading labs. Please try again.',
  }
}

function LabCard({
  lab,
  labTypeName,
  recommended = false,
}: {
  lab: Lab
  labTypeName?: string
  recommended?: boolean
}) {
  const available = seatsAvailable(lab)
  const isFull = available === 0
  const startDateLabel =
    typeof lab.startDate?.toDate === 'function'
      ? formatDate(lab.startDate.toDate())
      : 'TBA'
  const totalSessions =
    typeof lab.totalSessions === 'number' && lab.totalSessions > 0
      ? lab.totalSessions
      : 16
  return (
    <Card
      className={`flex flex-col ${
        recommended ? 'border-2 border-electric-blue/50 shadow-md' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-deep-blue">{lab.name}</h2>
          {labTypeName && (
            <span className="mt-1 inline-block rounded-full bg-blue-light px-2.5 py-0.5 text-xs font-semibold text-electric-blue">
              🏷️ {labTypeName}
            </span>
          )}
        </div>
        <Badge variant={lab.status === 'ongoing' ? 'success' : 'info'}>
          {lab.status === 'ongoing' ? 'Ongoing' : 'Not Started'}
        </Badge>
      </div>

      <p className="mt-3 text-sm text-gray-600">
        📅 Starts {startDateLabel}
      </p>
      <p className="mt-1 text-sm text-gray-600">
        ⏱️ {Math.ceil(totalSessions / 2)} Weeks — Twice a Week
      </p>
      {lab.schedule && (
        <p className="mt-1 text-sm text-gray-600">🕕 {lab.schedule}</p>
      )}

      {/* Seats remaining */}
      <div className="mt-4">
        <p className="text-sm font-semibold text-deep-blue">
          💺 {available} / {TOTAL_SEATS} Seats Available
        </p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-blue-light">
          <div
            className={`h-full rounded-full ${
              isFull ? 'bg-seat-reserved' : 'bg-electric-blue'
            }`}
            style={{
              width: `${((TOTAL_SEATS - available) / TOTAL_SEATS) * 100}%`,
            }}
          />
        </div>
      </div>

      <div className="mt-6 flex-1" />
      {isFull ? (
        <a href="#waiting-list" className="block">
          <Button variant="secondary" className="w-full">
            Full — Join Waiting List
          </Button>
        </a>
      ) : (
        <Link href={`/available-labs/${lab.id}`} className="block">
          <Button className="w-full">Select This Lab</Button>
        </Link>
      )}
    </Card>
  )
}

export default function AvailableLabsPage() {
  const toast = useToast()
  const { user } = useAuth()
  const [labs, setLabs] = useState<Lab[]>([])
  const [labTypes, setLabTypes] = useState<LabType[]>([])
  const [loading, setLoading] = useState(true)
  const [fetchErrorMessage, setFetchErrorMessage] = useState('')
  const [waitingCount, setWaitingCount] = useState(0)
  const [joined, setJoined] = useState(false)
  const [serverError, setServerError] = useState('')

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<WaitingListForm>({ resolver: zodResolver(waitingListSchema) })

  function loadData() {
    setLoading(true)
    setFetchErrorMessage('')

    const waitingPromise = fetch('/api/waiting-list')
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)

    Promise.all([
      getCollection<Lab>('labs'),
      getCollection<LabType>('labTypes'),
      waitingPromise,
    ])
      .then(([allLabs, allTypes, waitingData]) => {
        setLabs(
          allLabs.filter(
            (lab) => lab.status === 'notStarted' || lab.status === 'ongoing'
          )
        )
        setLabTypes(allTypes)
        if (waitingData && typeof waitingData.count === 'number') {
          setWaitingCount(waitingData.count)
        }
      })
      .catch((err) => {
        const { category, userMessage } = classifyLoadError(err)
        console.error(`[AvailableLabs] loadData failed (category: ${category})`, err)
        setFetchErrorMessage(userMessage)
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [])

  async function joinWaitingList(data: WaitingListForm) {
    setServerError('')
    try {
      const res = await fetch('/api/waiting-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: data.fullName.trim(),
          email: data.email.trim().toLowerCase(),
          phone: data.phone.trim(),
        }),
      })
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        count?: number
      }

      if (typeof payload.count === 'number') {
        setWaitingCount(payload.count)
      }

      if (!res.ok) {
        if (payload.code === 'full') {
          setWaitingCount(WAITING_LIST_LIMIT)
          return
        }
        setServerError(payload.error || 'Something went wrong. Please try again.')
        return
      }

      setJoined(true)
      toast.success("You're on the waiting list! We'll email you soon.")
    } catch (err) {
      const { category, userMessage } = classifyLoadError(err)
      console.error(`[AvailableLabs] joinWaitingList failed (category: ${category})`, err)
      setServerError(userMessage)
      toast.error('Could not join the waiting list. Please try again.')
    }
  }

  const listFull = waitingCount >= WAITING_LIST_LIMIT
  const typeNameById = Object.fromEntries(labTypes.map((t) => [t.id, t.name]))
  const testTypeId = user?.englishTestTypeId ?? null
  const testTypeName = testTypeId ? typeNameById[testTypeId] : undefined
  const { recommended, other } = partitionLabsByTestType(labs, testTypeId)

  return (
    <div className="mx-auto max-w-6xl px-4 py-16">
      <h1 className="text-center text-3xl font-bold text-deep-blue sm:text-4xl">
        Available Labs
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-center text-gray-500">
        Pick a lab batch and grab one of the 6 desks before they fill up.
      </p>

      {loading ? (
        <div className="mt-12">
          <CardGridSkeleton count={3} cardClassName="h-72" />
        </div>
      ) : fetchErrorMessage ? (
        <ErrorState message={fetchErrorMessage} onRetry={loadData} />
      ) : labs.length === 0 ? (
        <p className="mt-12 text-center text-lg text-gray-600">
          No labs are currently open 😔 — join the waiting list below and
          we&apos;ll email you the moment a new lab opens!
        </p>
      ) : testTypeId ? (
        <div className="mt-12 space-y-12">
          {/* Recommended Labs matching the student's English Test Type */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-light pb-3">
              <div>
                <h2 className="text-xl font-bold text-deep-blue">
                  Recommended Labs ⭐
                </h2>
                <p className="mt-0.5 text-sm text-gray-500">
                  {testTypeName
                    ? `Matches your English Test Type: ${testTypeName}`
                    : 'Matches your chosen English Test Type'}
                </p>
              </div>
              {testTypeName && <Badge variant="info">🏷️ {testTypeName}</Badge>}
            </div>

            {recommended.length === 0 ? (
              <p className="mt-6 rounded-lab border border-dashed border-blue-light bg-lab-white/60 p-6 text-center text-sm text-gray-500">
                No {testTypeName ?? 'matching'} labs are open right now — you can still choose any lab under Other Labs below or join the waiting list.
              </p>
            ) : (
              <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {recommended.map((lab) => (
                  <LabCard
                    key={lab.id}
                    lab={lab}
                    labTypeName={
                      lab.labTypeId ? typeNameById[lab.labTypeId] : undefined
                    }
                    recommended
                  />
                ))}
              </div>
            )}
          </section>

          {/* Other Labs */}
          {other.length > 0 && (
            <section>
              <div className="border-b border-blue-light pb-3">
                <h2 className="text-xl font-bold text-deep-blue">Other Labs</h2>
                <p className="mt-0.5 text-sm text-gray-500">
                  All remaining open labs — you are still welcome to book any of these.
                </p>
              </div>
              <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {other.map((lab) => (
                  <LabCard
                    key={lab.id}
                    lab={lab}
                    labTypeName={
                      lab.labTypeId ? typeNameById[lab.labTypeId] : undefined
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {labs.map((lab) => (
            <LabCard
              key={lab.id}
              lab={lab}
              labTypeName={
                lab.labTypeId ? typeNameById[lab.labTypeId] : undefined
              }
            />
          ))}
        </div>
      )}

      {/* Waiting list */}
      <section id="waiting-list" className="mx-auto mt-16 max-w-md">
        <Card>
          <h2 className="text-center text-xl font-bold text-deep-blue">
            Join the Waiting List 📋
          </h2>

          {joined ? (
            <p className="mt-4 rounded-lab bg-green-50 px-4 py-3 text-center text-sm text-green-700">
              🎉 You&apos;re on the list! We&apos;ll email you as soon as a new
              lab opens.
            </p>
          ) : listFull ? (
            <p className="mt-4 rounded-lab bg-amber-50 px-4 py-3 text-center text-sm text-amber-800">
              The waiting list is full right now — please check back soon!
            </p>
          ) : (
            <>
              <p className="mt-2 text-center text-sm text-gray-500">
                Be the first to know when a seat opens up.
              </p>
              <form
                onSubmit={handleSubmit(joinWaitingList)}
                noValidate
                className="mt-6 flex flex-col gap-4"
              >
                <Input
                  label="Full Name"
                  name="fullName"
                  placeholder="Amaya Perera"
                  required
                  register={register('fullName')}
                  error={errors.fullName?.message}
                />
                <Input
                  label="Email"
                  name="email"
                  type="email"
                  placeholder="you@example.com"
                  required
                  register={register('email')}
                  error={errors.email?.message}
                />
                <Input
                  label="WhatsApp Number"
                  name="phone"
                  type="tel"
                  placeholder="0771234567"
                  required
                  register={register('phone')}
                  error={errors.phone?.message}
                />

                {serverError && (
                  <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
                    {serverError}
                  </p>
                )}

                <Button type="submit" loading={isSubmitting}>
                  Join Waiting List
                </Button>
              </form>
            </>
          )}
        </Card>
      </section>
    </div>
  )
}
