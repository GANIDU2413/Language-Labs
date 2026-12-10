'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { apiFetch } from '@/lib/apiClient'
import BookForm, { type AdminBookSeed } from '@/components/admin/BookForm'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'

interface AdminBookRow extends AdminBookSeed {
  createdAtMillis: number
  updatedAtMillis: number
}

export default function AdminBookstorePage() {
  const [books, setBooks] = useState<AdminBookRow[] | null>(null)
  const [editing, setEditing] = useState<AdminBookRow | null>(null)
  const [deleting, setDeleting] = useState<AdminBookRow | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const loadBooks = useCallback(async () => {
    try {
      const res = await apiFetch<{ books: AdminBookRow[] }>('/api/admin/books')
      setBooks(res.books)
    } catch {
      setBooks([])
      toast.error('Could not load Bookstore catalog.')
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadBooks())
  }, [loadBooks])

  async function handleSaved(message: string) {
    toast.success(message)
    setEditing(null)
    await loadBooks()
  }

  async function handleTogglePublished(book: AdminBookRow) {
    setTogglingId(book.id)
    try {
      await apiFetch(`/api/admin/books/${book.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ published: !book.published }),
      })
      toast.success(
        book.published
          ? `“${book.title}” is now hidden.`
          : `“${book.title}” is now published.`
      )
      await loadBooks()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not update visibility.'
      )
    } finally {
      setTogglingId(null)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await apiFetch(`/api/admin/books/${deleting.id}`, {
        method: 'DELETE',
      })
      toast.success(`Deleted “${deleting.title}” and its files.`)
      if (editing?.id === deleting.id) {
        setEditing(null)
      }
      setDeleting(null)
      await loadBooks()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete book.')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="px-4 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-deep-blue">Bookstore</h1>
          <p className="mt-1 text-sm text-gray-500">
            Upload, organize, hide, or remove digital books shown on the public
            bookshelf.
          </p>
        </div>
        <Link
          href="/bookstore"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lab border border-electric-blue px-4 py-2 text-sm font-semibold text-electric-blue transition-colors hover:bg-blue-light"
        >
          View Public Bookstore ↗
        </Link>
      </div>

      <BookForm
        key={editing?.id ?? 'new'}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSaved={handleSaved}
      />

      {/* Catalog List */}
      <div className="mt-10">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-deep-blue">
            Uploaded Books ({books ? books.length : '…'})
          </h2>
        </div>

        {books === null ? (
          <div className="mt-8 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : books.length === 0 ? (
          <Card className="mt-4 text-center">
            <p className="text-sm text-gray-500">
              No books uploaded yet. Add your first book above! 📚
            </p>
          </Card>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {books.map((book) => (
              <Card key={book.id} className="flex gap-4">
                <div className="relative aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-md border border-gray-200 bg-gray-100 shadow-xs sm:w-24">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={book.coverUrl}
                    alt={book.title}
                    className="h-full w-full object-cover"
                  />
                </div>

                <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={book.published ? 'success' : 'warning'}>
                        {book.published ? 'Published' : 'Hidden'}
                      </Badge>
                      <Badge variant="info">Order #{book.displayOrder}</Badge>
                    </div>
                    <h3 className="mt-2 truncate font-bold text-deep-blue">
                      {book.title}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs text-gray-600">
                      {book.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={togglingId === book.id}
                      onClick={() => handleTogglePublished(book)}
                    >
                      {book.published ? 'Hide' : 'Publish'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(book)
                        window.scrollTo({ top: 0, behavior: 'smooth' })
                      }}
                    >
                      Edit
                    </Button>
                    {book.published && (
                      <Link
                        href={`/bookstore/${book.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lab px-2.5 py-1.5 text-xs font-semibold text-electric-blue hover:bg-blue-light"
                      >
                        Preview ↗
                      </Link>
                    )}
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setDeleting(book)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleting && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Card className="w-full max-w-md">
            <h3 className="text-lg font-bold text-deep-blue">Delete Book?</h3>
            <p className="mt-2 text-sm text-gray-600">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-deep-blue">
                “{deleting.title}”
              </span>
              ? This permanently removes the book record, cover image, and PDF
              from storage.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <Button
                variant="ghost"
                disabled={deleteBusy}
                onClick={() => setDeleting(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={deleteBusy}
                onClick={confirmDelete}
              >
                Delete Book
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
