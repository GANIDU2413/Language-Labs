import type { Metadata } from 'next'
import { getPublishedBooks } from '@/lib/bookstoreServer'
import BookshelfView from '@/components/bookstore/BookshelfView'

export const metadata: Metadata = {
  title: 'Bookstore',
  description:
    'Browse and read English learning books and study handbooks in the Language Labs digital bookshelf.',
}

export const dynamic = 'force-dynamic'

export default async function BookstorePage() {
  const books = await getPublishedBooks()

  return (
    <div className="bg-lab-white text-deep-blue">
      {/* Page Header */}
      <section className="relative overflow-hidden bg-gradient-to-b from-blue-light/50 via-lab-white to-lab-white py-14 sm:py-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 right-1/4 h-96 w-96 rounded-full bg-electric-blue/10 blur-3xl"
        />

        <div className="mx-auto max-w-6xl px-4 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-electric-blue/30 bg-blue-light px-3.5 py-1 text-xs font-bold text-electric-blue">
            <span>📚</span>
            <span>Digital Reading Room</span>
          </div>

          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-deep-blue sm:text-5xl sm:leading-tight">
            Bookstore
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-gray-600 sm:text-lg">
            Browse our curated shelf of English learning handbooks and study
            guides — pick any book to read online.
          </p>
        </div>
      </section>

      <BookshelfView books={books} />
    </div>
  )
}
