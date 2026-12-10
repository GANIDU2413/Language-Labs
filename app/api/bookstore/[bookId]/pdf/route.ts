import type { Readable } from 'node:stream'
import { NextResponse } from 'next/server'
import {
  getAdminFirestore,
  getAdminStorageBucket,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import { checkPdfStreamRateLimit } from '@/lib/bookstoreServer'
import type { Book } from '@/types'

export const dynamic = 'force-dynamic'

interface RouteContext {
  params: Promise<{ bookId: string }>
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
} as const

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown'
}

function parseByteRange(
  rangeHeader: string,
  totalSize: number
): { start: number; end: number } | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) return 'invalid'

  const startStr = match[1]
  const endStr = match[2]

  if (startStr === '' && endStr === '') return 'invalid'

  if (startStr === '') {
    // Suffix range: bytes=-500
    const suffixLength = Number.parseInt(endStr, 10)
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return 'invalid'
    const start = Math.max(0, totalSize - suffixLength)
    return { start, end: totalSize - 1 }
  }

  const start = Number.parseInt(startStr, 10)
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return 'invalid'
  }

  if (endStr === '') {
    return { start, end: totalSize - 1 }
  }

  const requestedEnd = Number.parseInt(endStr, 10)
  if (!Number.isFinite(requestedEnd) || requestedEnd < start) {
    return 'invalid'
  }

  return { start, end: Math.min(requestedEnd, totalSize - 1) }
}

function nodeReadableToWebStream(nodeStream: Readable): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk: Buffer | Uint8Array | string) => {
        const bytes =
          typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
        controller.enqueue(bytes)
      })
      nodeStream.on('end', () => {
        controller.close()
      })
      nodeStream.on('error', (err) => {
        controller.error(err)
      })
    },
    cancel() {
      nodeStream.destroy()
    },
  })
}

async function resolvePublishedBookPdf(bookId: string) {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(bookId)) {
    return null
  }
  const db = getAdminFirestore()
  const snap = await db.collection('books').doc(bookId).get()
  if (!snap.exists) return null

  const book = snap.data() as Omit<Book, 'id'>
  if (book.published !== true || !book.pdfPath) {
    return null
  }

  const bucket = getAdminStorageBucket()
  const file = bucket.file(book.pdfPath)
  const [exists] = await file.exists()
  if (!exists) return null

  const [metadata] = await file.getMetadata()
  const size = Number(metadata.size ?? 0)
  if (!Number.isFinite(size) || size <= 0) return null

  return { file, size }
}

export async function HEAD(request: Request, context: RouteContext) {
  try {
    const rate = checkPdfStreamRateLimit(getClientIp(request))
    if (!rate.allowed) {
      return new NextResponse(null, {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          'Retry-After': String(rate.retryAfterSeconds),
        },
      })
    }

    const { bookId } = await context.params
    const resolved = await resolvePublishedBookPdf(bookId)
    if (!resolved) {
      return new NextResponse(null, { status: 404, headers: NO_STORE_HEADERS })
    }

    return new NextResponse(null, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(resolved.size),
      },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const rate = checkPdfStreamRateLimit(getClientIp(request))
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            'Retry-After': String(rate.retryAfterSeconds),
          },
        }
      )
    }

    const { bookId } = await context.params
    const resolved = await resolvePublishedBookPdf(bookId)
    if (!resolved) {
      return NextResponse.json(
        { error: 'Book not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    const { file, size } = resolved
    const rangeHeader = request.headers.get('range')

    if (rangeHeader) {
      const parsed = parseByteRange(rangeHeader, size)
      if (parsed === 'invalid') {
        return new NextResponse(null, {
          status: 416,
          headers: {
            ...NO_STORE_HEADERS,
            'Content-Range': `bytes */${size}`,
          },
        })
      }

      const { start, end } = parsed
      const chunkLength = end - start + 1
      const stream = file.createReadStream({ start, end })
      const webStream = nodeReadableToWebStream(stream)

      return new NextResponse(webStream, {
        status: 206,
        headers: {
          ...NO_STORE_HEADERS,
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Content-Length': String(chunkLength),
        },
      })
    }

    const stream = file.createReadStream()
    const webStream = nodeReadableToWebStream(stream)

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(size),
      },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
