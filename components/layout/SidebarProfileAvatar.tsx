'use client'

import { useState } from 'react'
import Image from 'next/image'

interface SidebarProfileAvatarProps {
  photoUrl?: string | null
  firstName?: string | null
  lastName?: string | null
  fullName?: string | null
  email?: string | null
}

function getInitials({
  firstName,
  lastName,
  fullName,
  email,
}: Omit<SidebarProfileAvatarProps, 'photoUrl'>): string {
  const first = firstName?.trim()
  const last = lastName?.trim()
  if (first && last) {
    return `${first[0]}${last[0]}`.toUpperCase()
  }

  const nameParts = fullName?.trim().split(/\s+/).filter(Boolean) ?? []
  if (nameParts.length >= 2) {
    return `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`.toUpperCase()
  }
  if (nameParts.length === 1) {
    return nameParts[0][0].toUpperCase()
  }

  if (first) return first[0].toUpperCase()
  if (last) return last[0].toUpperCase()

  const cleanEmail = email?.trim()
  if (cleanEmail) return cleanEmail[0].toUpperCase()

  return ''
}

export default function SidebarProfileAvatar({
  photoUrl,
  firstName,
  lastName,
  fullName,
  email,
}: SidebarProfileAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const cleanPhotoUrl = photoUrl?.trim() || null
  const showImage = Boolean(cleanPhotoUrl && cleanPhotoUrl !== failedUrl)
  const initials = getInitials({ firstName, lastName, fullName, email })
  const altText = fullName?.trim() || email?.trim() || 'Profile picture'

  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-electric-blue text-sm font-bold text-lab-white select-none">
      {showImage && cleanPhotoUrl ? (
        <Image
          key={cleanPhotoUrl}
          src={cleanPhotoUrl}
          alt={altText}
          width={44}
          height={44}
          onError={() => setFailedUrl(cleanPhotoUrl)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span aria-hidden={initials === ''}>{initials}</span>
      )}
    </span>
  )
}
