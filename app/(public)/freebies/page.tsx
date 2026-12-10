import type { Metadata } from 'next'
import FreeResources from '@/components/layout/FreeResources'

export const metadata: Metadata = {
  title: 'Freebies',
  description:
    'Explore free English learning PDFs, worksheets, and study posts from Language Labs.',
}

// Refresh server-fetched free resources at most every hour
export const revalidate = 3600

export default function FreebiesPage() {
  return (
    <div className="bg-lab-white text-deep-blue">
      {/* Page Header */}
      <section className="relative overflow-hidden bg-gradient-to-b from-blue-light/50 via-lab-white to-lab-white py-14 sm:py-20">
        {/* Subtle decorative lab background glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 right-1/4 h-96 w-96 rounded-full bg-electric-blue/10 blur-3xl"
        />

        <div className="mx-auto max-w-6xl px-4 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-electric-blue/30 bg-blue-light px-3.5 py-1 text-xs font-bold text-electric-blue">
            <span>🧪</span>
            <span>Free Lab Materials</span>
          </div>

          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-deep-blue sm:text-5xl sm:leading-tight">
            Freebies
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-gray-600 sm:text-lg">
            Start experimenting right away — download free English PDFs and read
            helpful practice notes, no lab coat required.
          </p>
        </div>
      </section>

      {/* Free Resources Section */}
      <FreeResources />
    </div>
  )
}
