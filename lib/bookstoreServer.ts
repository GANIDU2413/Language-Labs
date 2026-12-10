import { z } from 'zod'
import { getAdminFirestore } from '@/lib/firebase-admin'
import {
  BOOK_MAX_DESCRIPTION_LENGTH,
  BOOK_MAX_TITLE_LENGTH,
  sortBooks,
} from '@/lib/bookstore'
import type { Book, PublicBook } from '@/types'

const safeBookIdRegex = /^[a-zA-Z0-9_-]{4,64}$/
const safeCoverPathRegex = /^books\/[a-zA-Z0-9_-]{4,64}\/cover-[0-9]+\.jpg$/
const safePdfPathRegex = /^books\/[a-zA-Z0-9_-]{4,64}\/book-[0-9]+\.pdf$/

export const bookCreateSchema = z.object({
  bookId: z.string().regex(safeBookIdRegex, 'Invalid book ID format.'),
  title: z
    .string()
    .trim()
    .min(1, 'Book name is required.')
    .max(BOOK_MAX_TITLE_LENGTH, `Book name must be at most ${BOOK_MAX_TITLE_LENGTH} characters.`),
  description: z
    .string()
    .trim()
    .min(1, 'Description is required.')
    .max(
      BOOK_MAX_DESCRIPTION_LENGTH,
      `Description must be at most ${BOOK_MAX_DESCRIPTION_LENGTH} characters.`
    ),
  coverUrl: z.string().url('Cover URL is invalid.'),
  coverPath: z.string().regex(safeCoverPathRegex, 'Invalid cover storage path.'),
  pdfUrl: z.string().url('PDF URL is invalid.'),
  pdfPath: z.string().regex(safePdfPathRegex, 'Invalid PDF storage path.'),
  published: z.boolean().default(true),
  displayOrder: z.coerce.number().int().min(0).max(10000).default(0),
})

export const bookUpdateSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Book name is required.')
    .max(BOOK_MAX_TITLE_LENGTH, `Book name must be at most ${BOOK_MAX_TITLE_LENGTH} characters.`)
    .optional(),
  description: z
    .string()
    .trim()
    .min(1, 'Description is required.')
    .max(
      BOOK_MAX_DESCRIPTION_LENGTH,
      `Description must be at most ${BOOK_MAX_DESCRIPTION_LENGTH} characters.`
    )
    .optional(),
  coverUrl: z.string().url('Cover URL is invalid.').optional(),
  coverPath: z
    .string()
    .regex(safeCoverPathRegex, 'Invalid cover storage path.')
    .optional(),
  pdfUrl: z.string().url('PDF URL is invalid.').optional(),
  pdfPath: z
    .string()
    .regex(safePdfPathRegex, 'Invalid PDF storage path.')
    .optional(),
  published: z.boolean().optional(),
  displayOrder: z.coerce.number().int().min(0).max(10000).optional(),
})

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export function toPublicBook(id: string, data: Omit<Book, 'id'>): PublicBook {
  return {
    id,
    title: data.title,
    description: data.description,
    coverUrl: data.coverUrl,
    displayOrder: typeof data.displayOrder === 'number' ? data.displayOrder : 0,
    createdAtMillis: toMillis(data.createdAt),
  }
}

export async function getPublishedBooks(): Promise<PublicBook[]> {
  try {
    const db = getAdminFirestore()
    const snap = await db
      .collection('books')
      .where('published', '==', true)
      .get()

    const books = snap.docs.map((doc) =>
      toPublicBook(doc.id, doc.data() as Omit<Book, 'id'>)
    )
    return sortBooks(books)
  } catch (err) {
    console.error('Failed to fetch published books:', err)
    return []
  }
}

export async function getPublishedBookById(
  bookId: string
): Promise<PublicBook | null> {
  if (!safeBookIdRegex.test(bookId)) return null
  try {
    const db = getAdminFirestore()
    const snap = await db.collection('books').doc(bookId).get()
    if (!snap.exists) return null
    const data = snap.data() as Omit<Book, 'id'>
    if (data.published !== true) return null
    return toPublicBook(snap.id, data)
  } catch (err) {
    console.error(`Failed to fetch book ${bookId}:`, err)
    return null
  }
}

// ---------------------------------------------------------------------------
// Sliding-window IP rate limiter for PDF Range streaming
// ---------------------------------------------------------------------------

const RATE_WINDOW_MS = 60_000
const MAX_PDF_REQUESTS_PER_WINDOW = 240
const ipHits = new Map<string, number[]>()

export function checkPdfStreamRateLimit(ip: string): {
  allowed: boolean
  retryAfterSeconds: number
} {
  const now = Date.now()
  const cutoff = now - RATE_WINDOW_MS

  // Prune stale keys periodically to bound memory
  if (ipHits.size > 1000) {
    for (const [key, timestamps] of ipHits.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff)
      if (fresh.length === 0) {
        ipHits.delete(key)
      } else {
        ipHits.set(key, fresh)
      }
    }
  }

  const existing = ipHits.get(ip) ?? []
  const recent = existing.filter((t) => t > cutoff)

  if (recent.length >= MAX_PDF_REQUESTS_PER_WINDOW) {
    const oldest = recent[0] ?? now
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000)
    )
    ipHits.set(ip, recent)
    return { allowed: false, retryAfterSeconds }
  }

  recent.push(now)
  ipHits.set(ip, recent)
  return { allowed: true, retryAfterSeconds: 0 }
}
