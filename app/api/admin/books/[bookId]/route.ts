import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import {
  deleteAdminStorageFile,
  requireAdminUser,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import { bookUpdateSchema } from '@/lib/bookstoreServer'
import type { Book } from '@/types'

interface RouteContext {
  params: Promise<{ bookId: string }>
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { bookId } = await context.params
    if (!bookId) {
      return NextResponse.json({ error: 'Missing bookId.' }, { status: 400 })
    }

    const docRef = db.collection('books').doc(bookId)
    const existingSnap = await docRef.get()
    if (!existingSnap.exists) {
      return NextResponse.json({ error: 'Book not found.' }, { status: 404 })
    }

    const body = await request.json().catch(() => ({}))
    const parsed = bookUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid book update.' },
        { status: 400 }
      )
    }

    const d = parsed.data
    const expectedPrefix = `books/${bookId}/`
    if (d.coverPath && !d.coverPath.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: 'Cover path must match the book ID.' },
        { status: 400 }
      )
    }
    if (d.pdfPath && !d.pdfPath.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: 'PDF path must match the book ID.' },
        { status: 400 }
      )
    }
    if ((d.coverUrl && !d.coverPath) || (!d.coverUrl && d.coverPath)) {
      return NextResponse.json(
        { error: 'Both coverUrl and coverPath are required when replacing a cover.' },
        { status: 400 }
      )
    }
    if ((d.pdfUrl && !d.pdfPath) || (!d.pdfUrl && d.pdfPath)) {
      return NextResponse.json(
        { error: 'Both pdfUrl and pdfPath are required when replacing a PDF.' },
        { status: 400 }
      )
    }

    const existing = existingSnap.data() as Omit<Book, 'id'>
    const updates: Record<string, unknown> = {
      updatedAt: Timestamp.now(),
    }

    if (d.title !== undefined) updates.title = d.title
    if (d.description !== undefined) updates.description = d.description
    if (d.published !== undefined) updates.published = d.published
    if (d.displayOrder !== undefined) updates.displayOrder = d.displayOrder
    if (d.coverUrl !== undefined && d.coverPath !== undefined) {
      updates.coverUrl = d.coverUrl
      updates.coverPath = d.coverPath
    }
    if (d.pdfUrl !== undefined && d.pdfPath !== undefined) {
      updates.pdfUrl = d.pdfUrl
      updates.pdfPath = d.pdfPath
    }

    await docRef.update(updates)

    // Delete replaced files from Storage only after Firestore update succeeds
    const deletions: Promise<void>[] = []
    if (d.coverPath && existing.coverPath && existing.coverPath !== d.coverPath) {
      deletions.push(deleteAdminStorageFile(existing.coverPath))
    }
    if (d.pdfPath && existing.pdfPath && existing.pdfPath !== d.pdfPath) {
      deletions.push(deleteAdminStorageFile(existing.pdfPath))
    }
    if (deletions.length > 0) {
      await Promise.all(deletions)
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { bookId } = await context.params
    if (!bookId) {
      return NextResponse.json({ error: 'Missing bookId.' }, { status: 400 })
    }

    const docRef = db.collection('books').doc(bookId)
    const existingSnap = await docRef.get()
    if (!existingSnap.exists) {
      return NextResponse.json({ error: 'Book not found.' }, { status: 404 })
    }

    const existing = existingSnap.data() as Omit<Book, 'id'>
    await Promise.all([
      deleteAdminStorageFile(existing.coverPath),
      deleteAdminStorageFile(existing.pdfPath),
    ])
    await docRef.delete()

    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
