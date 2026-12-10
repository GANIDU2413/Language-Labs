'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import Link from 'next/link'
import type { PublicBook } from '@/types'

const PdfBookReader = dynamic(
  () => import('@/components/bookstore/PdfBookReader'),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-deep-blue text-lab-white">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-electric-blue border-t-transparent" />
        <p className="text-sm font-medium text-blue-light">
          Loading book reader...
        </p>
      </div>
    ),
  }
)

export default function BookDetailClient({ book }: { book: PublicBook }) {
  const [readerOpen, setReaderOpen] = useState(false)

  return (
    <>
      <div className="bg-lab-white text-deep-blue">
        <section className="relative overflow-hidden bg-gradient-to-b from-blue-light/50 via-lab-white to-lab-white py-12 sm:py-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-40 right-1/4 h-96 w-96 rounded-full bg-electric-blue/10 blur-3xl"
          />

          <div className="mx-auto max-w-5xl px-4">
            <Link
              href="/bookstore"
              className="inline-flex items-center gap-2 rounded-lab border border-electric-blue/30 bg-white px-4 py-2 text-xs font-bold text-deep-blue shadow-xs transition-colors hover:bg-blue-light sm:text-sm"
            >
              ← Back to Bookstore
            </Link>

            <div className="mt-8 grid grid-cols-1 items-center gap-10 md:grid-cols-12">
              {/* Book Cover */}
              <div className="flex justify-center md:col-span-5">
                <div className="relative aspect-[2/3] w-56 overflow-hidden rounded-r-xl rounded-l-sm border border-amber-900/15 bg-white shadow-[0_22px_45px_-12px_rgba(10,22,40,0.45)] sm:w-68">
                  <Image
                    src={book.coverUrl}
                    alt={book.title}
                    fill
                    priority
                    sizes="(max-width: 768px) 224px, 272px"
                    className="object-cover"
                  />
                  {/* Subtle book spine crease */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/25 via-black/5 to-transparent"
                  />
                </div>
              </div>

              {/* Book Details & Read Button */}
              <div className="md:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-electric-blue/30 bg-blue-light px-3.5 py-1 text-xs font-bold text-electric-blue">
                  <span>📖</span>
                  <span>Digital Library</span>
                </div>

                <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-deep-blue sm:text-4xl sm:leading-tight">
                  {book.title}
                </h1>

                <p className="mt-4 whitespace-pre-line text-base leading-relaxed text-gray-600 sm:text-lg">
                  {book.description}
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setReaderOpen(true)}
                    className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lab bg-electric-blue px-8 py-3.5 text-base font-bold text-lab-white shadow-md transition-all hover:scale-[1.02] hover:bg-electric-blue/90 hover:shadow-lg"
                  >
                    <span>📖</span>
                    <span>Read Book</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {readerOpen && (
        <PdfBookReader
          bookId={book.id}
          title={book.title}
          onClose={() => setReaderOpen(false)}
        />
      )}
    </>
  )
}
