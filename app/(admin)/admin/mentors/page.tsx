'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { apiFetch } from '@/lib/apiClient'
import { buildTimestampedStoragePath, uploadFileWithProgress } from '@/lib/storage'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { UnifiedMentor } from '@/types'

const createMentorSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+94|0)7\d{8}$|^\+?\d{9,15}$/,
      'Enter a valid WhatsApp number (e.g. 0771234567)'
    ),
  experience: z.string().trim().min(3, 'Experience is required'),
})

type CreateMentorForm = z.infer<typeof createMentorSchema>

export default function AdminMentorsPage() {
  const [mentors, setMentors] = useState<UnifiedMentor[] | null>(null)
  const [founder, setFounder] = useState<UnifiedMentor | null>(null)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [fileInputKey, setFileInputKey] = useState(0)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [toggling, setToggling] = useState<UnifiedMentor | null>(null)
  const [toggleBusy, setToggleBusy] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateMentorForm>({
    resolver: zodResolver(createMentorSchema),
  })

  const loadMentors = useCallback(async () => {
    try {
      const data = await apiFetch<{
        mentors: UnifiedMentor[]
        founder: UnifiedMentor | null
      }>('/api/admin/mentors')
      setLoadError('')
      setMentors(data.mentors)
      setFounder(data.founder)
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load mentors.'
      )
      setMentors([])
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadMentors())
  }, [loadMentors])

  function choosePhoto(file: File | null) {
    setPhotoFile(file)
    if (photoPreview) URL.revokeObjectURL(photoPreview)
    setPhotoPreview(file ? URL.createObjectURL(file) : null)
  }

  async function onSubmit(data: CreateMentorForm) {
    setFormError('')
    try {
      let photoUrl: string | undefined
      if (photoFile) {
        setUploadPct(0)
        photoUrl = await uploadFileWithProgress(
          photoFile,
          buildTimestampedStoragePath('mentors/avatars/avatar', photoFile.name),
          setUploadPct
        )
        setUploadPct(null)
      }

      await apiFetch('/api/admin/mentors', {
        method: 'POST',
        body: JSON.stringify({
          ...data,
          ...(photoUrl ? { photoUrl } : {}),
        }),
      })

      toast.success(
        `Created mentor account for ${data.firstName.trim()} ${data.lastName.trim()}.`
      )
      reset()
      choosePhoto(null)
      setFileInputKey((k) => k + 1)
      await loadMentors()
    } catch (err) {
      setUploadPct(null)
      const msg =
        err instanceof Error ? err.message : 'Could not create mentor account.'
      setFormError(msg)
      toast.error(msg)
    }
  }

  async function confirmToggleActive() {
    if (!toggling) return
    setToggleBusy(true)
    const nextActive = !toggling.active
    try {
      await apiFetch(`/api/admin/mentors/${toggling.uid}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: nextActive }),
      })
      toast.success(
        nextActive
          ? `${toggling.name} reactivated.`
          : `${toggling.name} deactivated.`
      )
      setToggling(null)
      await loadMentors()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update mentor status.'
      )
    } finally {
      setToggleBusy(false)
    }
  }

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Mentors 🧑‍🏫</h1>
      <p className="mt-1 text-sm text-gray-500">
        Create mentor accounts, manage profile details, and activate or deactivate access.
      </p>

      {loadError && (
        <div className="mt-6 max-w-2xl rounded-lab border border-red-200 bg-red-50 px-4 py-3 text-sm text-seat-reserved">
          {loadError}
        </div>
      )}

      {/* Create Mentor Form */}
      <Card className="mt-6 max-w-2xl">
        <h2 className="font-bold text-deep-blue">Add New Mentor</h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Creates a Firebase Auth login for the mentor. Passwords are never stored in Firestore.
        </p>

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="mt-4 flex flex-col gap-4"
        >
          {/* Profile picture */}
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-blue-light bg-blue-light"
              title="Upload profile picture"
            >
              {photoPreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photoPreview}
                  alt="Mentor preview"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-3xl">
                  🧑‍🏫
                </span>
              )}
            </button>
            <div>
              <p className="text-sm font-medium text-deep-blue">
                Profile Picture{' '}
                <span className="font-normal text-gray-400">(optional)</span>
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1 text-xs font-semibold text-electric-blue hover:underline"
              >
                {photoFile ? `Change (${photoFile.name})` : 'Choose image'}
              </button>
              {uploadPct !== null && (
                <p className="mt-1 text-xs text-electric-blue">
                  Uploading… {uploadPct}%
                </p>
              )}
            </div>
            <input
              key={fileInputKey}
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => choosePhoto(e.target.files?.[0] ?? null)}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="First Name"
              name="firstName"
              placeholder="Kasun"
              required
              register={register('firstName')}
              error={errors.firstName?.message}
            />
            <Input
              label="Last Name"
              name="lastName"
              placeholder="Perera"
              required
              register={register('lastName')}
              error={errors.lastName?.message}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Email"
              name="email"
              type="email"
              placeholder="mentor@languagelabs.lk"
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
          </div>

          <Input
            label="Initial Password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            placeholder="Minimum 8 characters"
            required
            register={register('password')}
            error={errors.password?.message}
            suffix={
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="text-lg text-gray-400 hover:text-deep-blue"
              >
                {showPassword ? '🙈' : '👁️'}
              </button>
            }
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="experience"
              className="text-sm font-medium text-deep-blue"
            >
              Experience <span className="text-seat-reserved">*</span>
            </label>
            <textarea
              id="experience"
              rows={2}
              placeholder="e.g. 6 years teaching Spoken English & IELTS Speaking"
              {...register('experience')}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue placeholder:text-gray-400 outline-none focus:border-deep-blue"
            />
            {errors.experience && (
              <p className="text-sm text-seat-reserved">
                {errors.experience.message}
              </p>
            )}
          </div>

          {formError && (
            <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
              {formError}
            </p>
          )}

          <Button type="submit" size="lg" loading={isSubmitting}>
            Create Mentor Account
          </Button>
        </form>
      </Card>

      {/* Founder entry (read-only notice) */}
      {founder && (
        <div className="mt-10 max-w-4xl">
          <h2 className="text-lg font-bold text-deep-blue">Founder</h2>
          <Card className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border-2 border-blue-light bg-blue-light">
                {founder.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={founder.photoUrl}
                    alt={founder.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-2xl">
                    🧑‍🔬
                  </span>
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-deep-blue">{founder.name}</p>
                  <Badge variant="info">Founder</Badge>
                </div>
                <p className="text-sm text-gray-500">{founder.email}</p>
                {founder.whatsappNumber && (
                  <p className="text-xs text-gray-500">
                    WhatsApp: {founder.whatsappNumber}
                  </p>
                )}
                {founder.experience && (
                  <p className="mt-0.5 text-xs text-gray-600">
                    {founder.experience}
                  </p>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Mentors List */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">Mentor Team</h2>
      {!mentors ? (
        <div className="flex justify-center py-12">
          <LoadingSpinner size="md" />
        </div>
      ) : mentors.length === 0 ? (
        <Card className="mt-4 max-w-2xl text-center">
          <p className="text-3xl">🧑‍🏫</p>
          <p className="mt-2 font-semibold text-deep-blue">No mentors yet</p>
          <p className="mt-1 text-sm text-gray-500">
            Create your first mentor account above. You can also assign yourself (Founder) as a lab mentor.
          </p>
        </Card>
      ) : (
        <div className="mt-4 grid max-w-4xl grid-cols-1 gap-4 md:grid-cols-2">
          {mentors.map((mentor) => (
            <Card key={mentor.uid} className="flex flex-col justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border-2 border-blue-light bg-blue-light">
                  {mentor.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={mentor.photoUrl}
                      alt={mentor.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-2xl">
                      🧑‍🏫
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="truncate font-bold text-deep-blue">
                      {mentor.name}
                    </h3>
                    <Badge variant={mentor.active ? 'success' : 'danger'}>
                      {mentor.active ? 'Active' : 'Deactivated'}
                    </Badge>
                  </div>
                  <p className="truncate text-sm text-gray-500">{mentor.email}</p>
                  {mentor.whatsappNumber && (
                    <p className="text-xs text-gray-500">
                      WhatsApp: {mentor.whatsappNumber}
                    </p>
                  )}
                  {mentor.experience && (
                    <p className="mt-1.5 text-sm text-gray-600">
                      {mentor.experience}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex justify-end border-t border-blue-light pt-3">
                <Button
                  size="sm"
                  variant={mentor.active ? 'danger' : 'secondary'}
                  onClick={() => setToggling(mentor)}
                >
                  {mentor.active ? 'Deactivate' : 'Reactivate'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Deactivate / Reactivate confirmation modal */}
      {toggling && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md text-center">
            <p className="text-3xl">{toggling.active ? '⏸️' : '✅'}</p>
            <h3 className="mt-2 font-bold text-deep-blue">
              {toggling.active
                ? `Deactivate ${toggling.name}?`
                : `Reactivate ${toggling.name}?`}
            </h3>
            <p className="mt-2 text-sm text-gray-500">
              {toggling.active
                ? 'This mentor will immediately be blocked from logging in and cannot be assigned to new labs.'
                : 'This mentor will regain login access and can be assigned to labs again.'}
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <Button
                variant="ghost"
                onClick={() => setToggling(null)}
                disabled={toggleBusy}
              >
                Cancel
              </Button>
              <Button
                variant={toggling.active ? 'danger' : 'primary'}
                loading={toggleBusy}
                onClick={confirmToggleActive}
              >
                {toggling.active ? 'Yes, Deactivate' : 'Yes, Reactivate'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
