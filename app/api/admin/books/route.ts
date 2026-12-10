import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { sortBooks } from '@/lib/bookstore'
import { bookCreateSchema } from '@/lib/bookstoreServer'
import type { Book } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const snap = await db.collection('books').get()
    const books = snap.docs.map((doc) => {
      const data = doc.data() as Omit<Book, 'id'>
      return {
        id: doc.id,
        title: data.title,
        description: data.description,
        coverUrl: data.coverUrl,
        coverPath: data.coverPath,
        pdfUrl: data.pdfUrl,
        pdfPath: data.pdfPath,
        published: data.published === true,
        displayOrder: typeof data.displayOrder === 'number' ? data.displayOrder : 0,
        uploadedBy: data.uploadedBy ?? '',
        createdAtMillis: toMillis(data.createdAt),
        updatedAtMillis: toMillis(data.updatedAt),
      }
    })

    return NextResponse.json({ books: sortBooks(books) })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { uid, db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = bookCreateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid book payload.' },
        { status: 400 }
      )
    }

    const d = parsed.data
    const expectedPrefix = `books/${d.bookId}/`
    if (
      !d.coverPath.startsWith(expectedPrefix) ||
      !d.pdfPath.startsWith(expectedPrefix)
    ) {
      return NextResponse.json(
        { error: 'Storage paths must match the target book ID.' },
        { status: 400 }
      )
    }

    const nowTs = Timestamp.now()
    const docRef = db.collection('books').doc(d.bookId)

    await docRef.create({
      title: d.title,
      description: d.description,
      coverUrl: d.coverUrl,
      coverPath: d.coverPath,
      pdfUrl: d.pdfUrl,
      pdfPath: d.pdfPath,
      published: d.published,
      displayOrder: d.displayOrder,
      uploadedBy: uid,
      createdAt: nowTs,
      updatedAt: nowTs,
    })

    return NextResponse.json({ id: d.bookId }, { status: 201 })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
