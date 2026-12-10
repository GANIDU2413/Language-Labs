'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FirebaseError } from 'firebase/app'
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { apiFetch } from '@/lib/apiClient'
import { buildTimestampedStoragePath, uploadFileWithProgress } from '@/lib/storage'
import { useAuth } from '@/hooks/useAuth'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { UnifiedMentor } from '@/types'

const profileSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
  phone: z
    .string()
    .trim()
    .regex(
      /^(?:\+94|0)7\d{8}$|^\+?\d{9,15}$/,
      'Enter a valid WhatsApp number (e.g. 0771234567)'
    ),
  experience: z.string().trim().min(3, 'Experience is required'),
})
type ProfileForm = z.infer<typeof profileSchema>

const emailSchema = z.object({
  newEmail: z.string().trim().email('Enter a valid email address'),
  currentPassword: z.string().min(1, 'Current password is required'),
})
type EmailForm = z.infer<typeof emailSchema>

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
type PasswordForm = z.infer<typeof passwordSchema>

export default function MentorProfilePage() {
  const { firebaseUser } = useAuth()
  const [mentor, setMentor] = useState<UnifiedMentor | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [photoUrl, setPhotoUrl] = useState<string | undefined>()
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const profileForm = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
  })
  const emailForm = useForm<EmailForm>({
    resolver: zodResolver(emailSchema),
  })
  const passwordForm = useForm<PasswordForm>({
    resolver: zodResolver(passwordSchema),
  })

  const loadProfile = useCallback(async () => {
    if (!firebaseUser) return
    try {
      const res = await apiFetch<{ mentor: UnifiedMentor }>('/api/mentor/profile')
      setLoadError('')
      setMentor(res.mentor)
      setPhotoUrl(res.mentor.photoUrl)
      profileForm.reset({
        firstName: res.mentor.firstName,
        lastName: res.mentor.lastName,
        phone: res.mentor.whatsappNumber ?? '',
        experience: res.mentor.experience ?? '',
      })
      emailForm.reset({
        newEmail: res.mentor.email,
        currentPassword: '',
      })
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load profile.'
      )
    } finally {
      setLoading(false)
    }
  }, [firebaseUser, profileForm, emailForm])

  useEffect(() => {
    if (firebaseUser) {
      void Promise.resolve().then(() => loadProfile())
    }
  }, [firebaseUser, loadProfile])

  function choosePhoto(file: File | null) {
    setPhotoFile(file)
    if (photoPreview) URL.revokeObjectURL(photoPreview)
    setPhotoPreview(file ? URL.createObjectURL(file) : null)
  }

  async function saveProfile(data: ProfileForm) {
    if (!firebaseUser) return
    try {
      let url = photoUrl
      if (photoFile) {
        setUploadPct(0)
        const path = mentor?.isFounder
          ? buildTimestampedStoragePath('mentor/profile', photoFile.name)
          : buildTimestampedStoragePath(`mentors/${firebaseUser.uid}/profile`, photoFile.name)
        url = await uploadFileWithProgress(photoFile, path, setUploadPct)
        setUploadPct(null)
        setPhotoUrl(url)
        setPhotoFile(null)
      }

      const res = await apiFetch<{ mentor: UnifiedMentor }>(
        '/api/mentor/profile',
        {
          method: 'PATCH',
          body: JSON.stringify({
            ...data,
            ...(url ? { photoUrl: url } : {}),
          }),
        }
      )
      setMentor(res.mentor)
      toast.success('Profile updated successfully.')
    } catch (err) {
      setUploadPct(null)
      toast.error(
        err instanceof Error ? err.message : 'Could not update profile.'
      )
    }
  }

  async function changeEmail(data: EmailForm) {
    const fbUser = auth.currentUser
    if (!fbUser?.email) {
      toast.error('You need to be logged in.')
      return
    }

    try {
      await reauthenticateWithCredential(
        fbUser,
        EmailAuthProvider.credential(fbUser.email, data.currentPassword)
      )
      // Force refresh ID token so auth_time reflects the recent re-authentication
      await fbUser.getIdToken(true)
    } catch (err) {
      const msg =
        err instanceof FirebaseError &&
        (err.code === 'auth/invalid-credential' ||
          err.code === 'auth/wrong-password')
          ? 'Current password is incorrect.'
          : 'Re-authentication failed. Please try again.'
      toast.error(msg)
      return
    }

    try {
      const res = await apiFetch<{ mentor: UnifiedMentor }>(
        '/api/mentor/profile',
        {
          method: 'PATCH',
          body: JSON.stringify({ email: data.newEmail.trim() }),
        }
      )
      setMentor(res.mentor)
      emailForm.reset({ newEmail: res.mentor.email, currentPassword: '' })
      toast.success('Email updated successfully.')
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update email.'
      )
    }
  }

  async function changePassword(data: PasswordForm) {
    const fbUser = auth.currentUser
    if (!fbUser?.email) {
      toast.error('You need to be logged in.')
      return
    }

    try {
      await reauthenticateWithCredential(
        fbUser,
        EmailAuthProvider.credential(fbUser.email, data.currentPassword)
      )
      await updatePassword(fbUser, data.newPassword)
      passwordForm.reset()
      toast.success('Password updated successfully.')
    } catch (err) {
      const msg =
        err instanceof FirebaseError &&
        (err.code === 'auth/invalid-credential' ||
          err.code === 'auth/wrong-password')
          ? 'Current password is incorrect.'
          : 'Could not update password. Please try again.'
      toast.error(msg)
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <p className="max-w-lg rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
          {loadError}
        </p>
      </div>
    )
  }

  const displayPhoto = photoPreview ?? photoUrl

  return (
    <div className="px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-deep-blue">My Profile 👤</h1>
        {mentor?.isFounder && <Badge variant="info">Founder</Badge>}
      </div>
      <p className="mt-1 text-sm text-gray-500">
        Update your mentor details, profile photo, email, and password.
      </p>

      <div className="mt-6 grid max-w-4xl grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Profile Details */}
        <Card>
          <h2 className="font-bold text-deep-blue">Mentor Details</h2>
          <form
            onSubmit={profileForm.handleSubmit(saveProfile)}
            noValidate
            className="mt-4 flex flex-col gap-4"
          >
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-blue-light bg-blue-light"
                title="Change photo"
              >
                {displayPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={displayPhoto}
                    alt="Profile"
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
                  Profile Picture
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 text-xs font-semibold text-electric-blue hover:underline"
                >
                  {photoFile ? `Selected: ${photoFile.name}` : 'Click to change photo'}
                </button>
                {uploadPct !== null && (
                  <p className="mt-1 text-xs text-electric-blue">
                    Uploading… {uploadPct}%
                  </p>
                )}
              </div>
              <input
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
                required
                register={profileForm.register('firstName')}
                error={profileForm.formState.errors.firstName?.message}
              />
              <Input
                label="Last Name"
                name="lastName"
                required
                register={profileForm.register('lastName')}
                error={profileForm.formState.errors.lastName?.message}
              />
            </div>

            <Input
              label="WhatsApp Number"
              name="phone"
              type="tel"
              required
              register={profileForm.register('phone')}
              error={profileForm.formState.errors.phone?.message}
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
                rows={3}
                {...profileForm.register('experience')}
                className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue"
              />
              {profileForm.formState.errors.experience && (
                <p className="text-sm text-seat-reserved">
                  {profileForm.formState.errors.experience.message}
                </p>
              )}
            </div>

            <Button
              type="submit"
              size="lg"
              loading={profileForm.formState.isSubmitting}
            >
              Save Profile
            </Button>
          </form>
        </Card>

        {/* Security: Email & Password (both require re-authentication) */}
        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="font-bold text-deep-blue">Change Email 📧</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Requires your current password to re-authenticate.
            </p>
            <form
              onSubmit={emailForm.handleSubmit(changeEmail)}
              noValidate
              className="mt-4 flex flex-col gap-4"
            >
              <Input
                label="Email Address"
                name="newEmail"
                type="email"
                required
                register={emailForm.register('newEmail')}
                error={emailForm.formState.errors.newEmail?.message}
              />
              <Input
                label="Current Password"
                name="emailCurrentPassword"
                type="password"
                required
                register={emailForm.register('currentPassword')}
                error={emailForm.formState.errors.currentPassword?.message}
              />
              <Button
                type="submit"
                variant="secondary"
                loading={emailForm.formState.isSubmitting}
              >
                Update Email
              </Button>
            </form>
          </Card>

          <Card>
            <h2 className="font-bold text-deep-blue">Change Password 🔐</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Requires your current password to re-authenticate.
            </p>
            <form
              onSubmit={passwordForm.handleSubmit(changePassword)}
              noValidate
              className="mt-4 flex flex-col gap-4"
            >
              <Input
                label="Current Password"
                name="currentPassword"
                type="password"
                required
                register={passwordForm.register('currentPassword')}
                error={passwordForm.formState.errors.currentPassword?.message}
              />
              <Input
                label="New Password"
                name="newPassword"
                type="password"
                required
                register={passwordForm.register('newPassword')}
                error={passwordForm.formState.errors.newPassword?.message}
              />
              <Input
                label="Confirm New Password"
                name="confirmPassword"
                type="password"
                required
                register={passwordForm.register('confirmPassword')}
                error={passwordForm.formState.errors.confirmPassword?.message}
              />
              <Button
                type="submit"
                variant="secondary"
                loading={passwordForm.formState.isSubmitting}
              >
                Update Password
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </div>
  )
}
