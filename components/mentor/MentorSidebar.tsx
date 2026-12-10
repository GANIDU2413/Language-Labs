'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { signOut } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db } from '@/lib/firebase'
import { clearAuthCookie, useAuth } from '@/hooks/useAuth'
import Logo from '@/components/layout/Logo'
import SidebarProfileAvatar from '@/components/layout/SidebarProfileAvatar'

const mentorNavItems = [
  { href: '/mentor', icon: '🏠', label: 'Dashboard' },
  { href: '/mentor/labs', icon: '🧪', label: 'My Labs' },
  { href: '/mentor/check-ins', icon: '⏱️', label: 'Check-Ins' },
  { href: '/mentor/attendance', icon: '📋', label: 'Student Attendance' },
  { href: '/mentor/zoom-links', icon: '📹', label: 'Zoom Links' },
  { href: '/mentor/resources', icon: '📁', label: 'Resources' },
  { href: '/mentor/leave', icon: '🗓️', label: 'Leave' },
  { href: '/mentor/feedback', icon: '⭐', label: 'Feedback' },
  { href: '/mentor/profile', icon: '👤', label: 'My Profile' },
]

export default function MentorSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const { user, firebaseUser, isAdmin } = useAuth()
  const [photoUrl, setPhotoUrl] = useState<string | undefined>()

  // Live profile photo from admins/profile (Founder in mentor mode) or mentors/{uid}
  useEffect(() => {
    if (!firebaseUser?.uid) return
    const targetRef = isAdmin
      ? doc(db, 'admins', 'profile')
      : doc(db, 'mentors', firebaseUser.uid)
    const unsubscribe = onSnapshot(
      targetRef,
      (snap) => {
        const data = snap.data() as { photoUrl?: string } | undefined
        setPhotoUrl(data?.photoUrl)
      },
      () => setPhotoUrl(undefined)
    )
    return unsubscribe
  }, [firebaseUser?.uid, isAdmin])

  const isActive = (href: string) =>
    href === '/mentor' ? pathname === '/mentor' : pathname.startsWith(href)

  async function logout() {
    await signOut(auth)
    clearAuthCookie()
    router.push('/login')
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col bg-deep-blue md:flex">
        <div className="border-b border-white/10 px-5 py-4">
          <Logo href="/mentor" />
        </div>

        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
          <SidebarProfileAvatar
            photoUrl={photoUrl}
            firstName={user?.firstName}
            lastName={user?.lastName}
            fullName={user?.fullName}
            email={user?.email}
          />
          <div className="min-w-0">
            <p className="truncate font-semibold text-lab-white">
              {user?.fullName ?? 'Mentor'}
            </p>
            <p className="text-xs text-electric-blue">
              {isAdmin ? 'Founder · Mentor Mode' : 'Lab Mentor'}
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {mentorNavItems.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`flex items-center gap-3 rounded-lab px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive(item.href)
                      ? 'bg-electric-blue text-lab-white'
                      : 'text-gray-300 hover:bg-white/10 hover:text-lab-white'
                  }`}
                >
                  <span>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            ))}
            {isAdmin && (
              <li className="mt-3 border-t border-white/10 pt-3">
                <Link
                  href="/admin"
                  className="flex items-center gap-3 rounded-lab px-3 py-2.5 text-sm font-medium text-amber-200 transition-colors hover:bg-white/10 hover:text-lab-white"
                >
                  <span>🏛️</span>
                  <span className="truncate">Founder Control Panel</span>
                </Link>
              </li>
            )}
          </ul>
        </nav>

        <div className="border-t border-white/10 p-3">
          <button
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lab px-3 py-2.5 text-sm font-medium text-gray-300 transition-colors hover:bg-seat-reserved/20 hover:text-lab-white"
          >
            <span>🚪</span> Logout
          </button>
        </div>
      </aside>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-40 bg-deep-blue md:hidden">
        <ul className="flex overflow-x-auto px-1 py-1.5">
          {mentorNavItems.map((item) => (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                className={`relative flex w-16 flex-col items-center gap-0.5 rounded-lab px-1 py-1.5 text-center ${
                  isActive(item.href) ? 'bg-electric-blue' : ''
                }`}
              >
                <span className="text-lg">{item.icon}</span>
                <span className="w-full truncate text-[10px] text-lab-white">
                  {item.label}
                </span>
              </Link>
            </li>
          ))}
          {isAdmin && (
            <li className="shrink-0">
              <Link
                href="/admin"
                className="relative flex w-16 flex-col items-center gap-0.5 rounded-lab px-1 py-1.5 text-center"
              >
                <span className="text-lg">🏛️</span>
                <span className="w-full truncate text-[10px] text-amber-200">
                  Founder
                </span>
              </Link>
            </li>
          )}
          <li className="shrink-0">
            <button
              onClick={logout}
              className="flex w-16 flex-col items-center gap-0.5 px-1 py-1.5"
            >
              <span className="text-lg">🚪</span>
              <span className="text-[10px] text-lab-white">Logout</span>
            </button>
          </li>
        </ul>
      </nav>
    </>
  )
}
