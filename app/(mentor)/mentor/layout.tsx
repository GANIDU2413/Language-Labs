'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import MentorSidebar from '@/components/mentor/MentorSidebar'
import LoadingSpinner from '@/components/ui/LoadingSpinner'

export default function MentorAreaLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const { loading, canMentor } = useAuth()

  useEffect(() => {
    if (!loading && !canMentor) router.push('/login')
  }, [loading, canMentor, router])

  if (loading || !canMentor) return <LoadingSpinner size="lg" fullPage />

  return (
    <div className="min-h-screen bg-blue-light/40">
      <MentorSidebar />
      <div className="pb-24 md:pb-0 md:pl-64">{children}</div>
    </div>
  )
}
