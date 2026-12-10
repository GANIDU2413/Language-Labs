export const BOOK_MAX_TITLE_LENGTH = 140
export const BOOK_MAX_DESCRIPTION_LENGTH = 500
export const BOOK_MAX_PDF_BYTES = 25 * 1024 * 1024 // 25 MB
export const BOOK_MAX_COVER_BYTES = 2 * 1024 * 1024 // 2 MB
export const BOOK_COVER_WIDTH = 600
export const BOOK_COVER_HEIGHT = 900 // 2:3 book cover ratio

/** Check real file header magic bytes for PDF (%PDF-). */
export async function validatePdfMagicBytes(file: File): Promise<boolean> {
  if (file.size < 5) return false
  const buffer = await file.slice(0, 5).arrayBuffer()
  const bytes = new Uint8Array(buffer)
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  )
}

/** Check real file header magic bytes for JPG, PNG, or WebP. */
export async function detectImageTypeFromMagicBytes(
  file: File
): Promise<'jpeg' | 'png' | 'webp' | null> {
  if (file.size < 12) return null
  const buffer = await file.slice(0, 12).arrayBuffer()
  const b = new Uint8Array(buffer)

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'jpeg'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'png'
  }

  // WebP: RIFF....WEBP
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'webp'
  }

  return null
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not decode thumbnail image.'))
    img.src = src
  })
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode cover image.'))
          return
        }
        resolve(blob)
      },
      'image/jpeg',
      quality
    )
  })
}

/**
 * Center-crop and resize a validated thumbnail image to a standard 2:3 cover
 * ratio (600x900) and compress as JPEG under BOOK_MAX_COVER_BYTES.
 */
export async function resizeCoverToBookRatio(
  file: File
): Promise<{ file: File; previewUrl: string }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImageElement(objectUrl)
    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    if (!srcW || !srcH) {
      throw new Error('Thumbnail image has invalid dimensions.')
    }

    const targetRatio = BOOK_COVER_WIDTH / BOOK_COVER_HEIGHT
    const srcRatio = srcW / srcH

    let sx = 0
    let sy = 0
    let sWidth = srcW
    let sHeight = srcH

    if (srcRatio > targetRatio) {
      // Source is wider than 2:3 — crop horizontally
      sWidth = Math.round(srcH * targetRatio)
      sx = Math.round((srcW - sWidth) / 2)
    } else if (srcRatio < targetRatio) {
      // Source is taller than 2:3 — crop vertically
      sHeight = Math.round(srcW / targetRatio)
      sy = Math.round((srcH - sHeight) / 2)
    }

    const canvas = document.createElement('canvas')
    canvas.width = BOOK_COVER_WIDTH
    canvas.height = BOOK_COVER_HEIGHT
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.')
    }

    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, BOOK_COVER_WIDTH, BOOK_COVER_HEIGHT)
    ctx.drawImage(
      img,
      sx,
      sy,
      sWidth,
      sHeight,
      0,
      0,
      BOOK_COVER_WIDTH,
      BOOK_COVER_HEIGHT
    )

    let quality = 0.88
    let blob = await canvasToBlob(canvas, quality)
    while (blob.size > BOOK_MAX_COVER_BYTES && quality > 0.45) {
      quality -= 0.1
      blob = await canvasToBlob(canvas, quality)
    }

    if (blob.size > BOOK_MAX_COVER_BYTES) {
      throw new Error('Compressed cover image still exceeds 2 MB.')
    }

    const processedFile = new File([blob], 'cover.jpg', { type: 'image/jpeg' })
    const previewUrl = URL.createObjectURL(processedFile)
    return { file: processedFile, previewUrl }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function sortBooks<
  T extends { displayOrder?: number; createdAtMillis?: number },
>(books: T[]): T[] {
  return [...books].sort((a, b) => {
    const orderA = typeof a.displayOrder === 'number' ? a.displayOrder : 0
    const orderB = typeof b.displayOrder === 'number' ? b.displayOrder : 0
    if (orderA !== orderB) return orderA - orderB
    return (b.createdAtMillis ?? 0) - (a.createdAtMillis ?? 0)
  })
}

export function buildBookStoragePaths(bookId: string) {
  const ts = Date.now()
  return {
    coverPath: `books/${bookId}/cover-${ts}.jpg`,
    pdfPath: `books/${bookId}/book-${ts}.pdf`,
  }
}
