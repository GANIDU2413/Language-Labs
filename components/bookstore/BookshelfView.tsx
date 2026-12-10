'use client'

import { useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import type { PublicBook } from '@/types'

export default function BookshelfView({ books }: { books: PublicBook[] }) {
  const [searchQuery, setSearchQuery] = useState('')

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return books
    return books.filter((book) => book.title.toLowerCase().includes(q))
  }, [books, searchQuery])

  return (
    <section className="bg-blue-light/40">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        {/* Search Bar */}
        {books.length > 0 && (
          <div className="mx-auto mb-10 max-w-md">
            <label htmlFor="bookstore-search" className="sr-only">
              Search books by name
            </label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-gray-400"
              >
                🔍
              </span>
              <input
                id="bookstore-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search books by name..."
                className="w-full rounded-lab border border-blue-light bg-lab-white py-3 pl-10 pr-4 text-sm text-deep-blue shadow-xs outline-none transition focus:border-electric-blue focus:ring-2 focus:ring-electric-blue/20"
              />
            </div>
          </div>
        )}

        {/* Empty or Bookshelf Grid */}
        {books.length === 0 ? (
          <div className="mx-auto max-w-md rounded-[20px] border border-blue-light bg-lab-white p-10 text-center shadow-sm">
            <p className="text-4xl">📚</p>
            <p className="mt-3 text-lg font-bold text-deep-blue">
              No books yet
            </p>
            <p className="mt-1 text-sm text-gray-500">
              Our digital shelves are being stocked — check back soon!
            </p>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="mx-auto max-w-md rounded-[20px] border border-blue-light bg-lab-white p-10 text-center shadow-sm">
            <p className="text-3xl">🔍</p>
            <p className="mt-3 text-base font-bold text-deep-blue">
              No matching books found
            </p>
            <p className="mt-1 text-sm text-gray-500">
              Try a different book name or{' '}
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="font-semibold text-electric-blue underline"
              >
                clear search
              </button>
              .
            </p>
          </div>
        ) : (
          /* Wooden Bookcase Frame */
          <div className="overflow-hidden rounded-2xl border-x-[10px] border-t-[10px] border-[#6E4423] bg-gradient-to-b from-[#F8F1E7] to-[#EFE4D4] shadow-[0_18px_45px_rgba(30,20,10,0.22)]">
            <div className="grid grid-cols-2 gap-x-0 gap-y-4 md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
              {filteredBooks.map((book) => (
                <div
                  key={book.id}
                  className="flex flex-col justify-end pt-7 sm:pt-8"
                >
                  <Link
                    href={`/bookstore/${book.id}`}
                    className="group relative z-10 mx-auto flex w-28 flex-col items-center sm:w-32"
                  >
                    {/* Book Standing on Shelf */}
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-r-md rounded-l-[3px] border border-black/15 bg-white shadow-[0_10px_18px_-4px_rgba(35,20,5,0.55)] transition-all duration-300 group-hover:-translate-y-2.5 group-hover:shadow-[0_18px_28px_-6px_rgba(35,20,5,0.6)]">
                      <Image
                        src={book.coverUrl}
                        alt={book.title}
                        fill
                        sizes="(max-width: 640px) 112px, 128px"
                        className="object-cover"
                      />
                      {/* Spine highlight */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-0 w-2.5 bg-gradient-to-r from-black/25 via-white/20 to-transparent"
                      />
                    </div>

                    {/* Soft contact shadow directly under book on the shelf */}
                    <div
                      aria-hidden="true"
                      className="-mb-0.5 h-1.5 w-[88%] rounded-full bg-black/35 blur-[2px] transition-all duration-300 group-hover:w-[74%] group-hover:bg-black/20"
                    />
                  </Link>

                  {/* Continuous CSS Wooden Shelf Plank + Label */}
                  <div className="w-full">
                    <div className="h-2.5 w-full border-t border-[#E6B88A] bg-gradient-to-b from-[#D2955B] to-[#B07139]" />
                    <Link
                      href={`/bookstore/${book.id}`}
                      title={book.title}
                      className="block w-full border-b-2 border-[#5B3516] bg-gradient-to-b from-[#9B5E2C] to-[#7A471E] px-2 py-1.5 text-center text-xs font-bold text-amber-50 shadow-[0_6px_12px_rgba(35,20,5,0.35)] transition-colors hover:text-white"
                    >
                      <span className="block truncate">{book.title}</span>
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Bookcase Base Rail */}
            <div
              aria-hidden="true"
              className="h-3 w-full bg-gradient-to-b from-[#7A4922] to-[#563216]"
            />
          </div>
        )}
      </div>
    </section>
  )
}
