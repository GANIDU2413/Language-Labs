import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getPublishedBookById } from '@/lib/bookstoreServer'
import BookDetailClient from '@/components/bookstore/BookDetailClient'

export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ bookId: string }>
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { bookId } = await params
  const book = await getPublishedBookById(bookId)
  if (!book) {
    return {
      title: 'Book Not Found',
    }
  }
  return {
    title: book.title,
    description: book.description,
  }
}

export default async function BookstoreBookPage({ params }: PageProps) {
  const { bookId } = await params
  const book = await getPublishedBookById(bookId)
  if (!book) {
    notFound()
  }

  return <BookDetailClient book={book} />
}
