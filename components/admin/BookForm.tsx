'use client'

import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { v4 as uuidv4 } from 'uuid'
import { auth } from '@/lib/firebase'
import { deleteFile, uploadFileWithProgress } from '@/lib/storage'
import {
  BOOK_MAX_COVER_BYTES,
  BOOK_MAX_DESCRIPTION_LENGTH,
  BOOK_MAX_PDF_BYTES,
  BOOK_MAX_TITLE_LENGTH,
  buildBookStoragePaths,
  detectImageTypeFromMagicBytes,
  resizeCoverToBookRatio,
  validatePdfMagicBytes,
} from '@/lib/bookstore'
import { apiFetch } from '@/lib/apiClient'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'

const bookFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Book name is required')
    .max(
      BOOK_MAX_TITLE_LENGTH,
      `Book name must be at most ${BOOK_MAX_TITLE_LENGTH} characters`
    ),
  description: z
    .string()
    .trim()
    .min(1, 'Description is required')
    .max(
      BOOK_MAX_DESCRIPTION_LENGTH,
      `Description must be at most ${BOOK_MAX_DESCRIPTION_LENGTH} characters`
    ),
  displayOrder: z.preprocess(
    (v) => (v === '' || v === undefined ? 0 : v),
    z.coerce.number().int().min(0, 'Order must be 0 or higher').max(10000)
  ),
  published: z.boolean(),
})

type BookFormInput = z.input<typeof bookFormSchema>
type BookFormValues = z.output<typeof bookFormSchema>

export interface AdminBookSeed {
  id: string
  title: string
  description: string
  coverUrl: string
  coverPath: string
  pdfUrl: string
  pdfPath: string
  published: boolean
  displayOrder: number
}

interface BookFormProps {
  editing: AdminBookSeed | null
  onCancelEdit: () => void
  onSaved: (message: string) => Promise<void>
}

export default function BookForm({
  editing,
  onCancelEdit,
  onSaved,
}: BookFormProps) {
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [pdfError, setPdfError] = useState('')
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string>(
    editing?.coverUrl ?? ''
  )
  const [coverError, setCoverError] = useState('')
  const [processingCover, setProcessingCover] = useState(false)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [serverError, setServerError] = useState('')

  const {
    register,
    control,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<BookFormInput, unknown, BookFormValues>({
    resolver: zodResolver(bookFormSchema),
    defaultValues: {
      title: editing?.title ?? '',
      description: editing?.description ?? '',
      displayOrder: editing?.displayOrder ?? 0,
      published: editing?.published ?? true,
    },
  })

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (coverPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(coverPreviewUrl)
      }
    }
  }, [coverPreviewUrl])

  const descriptionValue =
    useWatch({ control, name: 'description' }) ?? ''
  const publishedValue =
    useWatch({ control, name: 'published' }) ?? true

  async function handlePdfChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null
    setPdfError('')
    if (!picked) {
      setPdfFile(null)
      return
    }
    if (picked.size > BOOK_MAX_PDF_BYTES) {
      setPdfFile(null)
      setPdfError('PDF file must be 25 MB or smaller.')
      return
    }
    const isPdf = await validatePdfMagicBytes(picked)
    if (!isPdf) {
      setPdfFile(null)
      setPdfError('Invalid file. Please upload a real PDF file.')
      return
    }
    const normalizedPdf =
      picked.type === 'application/pdf'
        ? picked
        : new File([picked], picked.name, { type: 'application/pdf' })
    setPdfFile(normalizedPdf)
  }

  async function handleCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null
    setCoverError('')
    if (!picked) {
      setCoverFile(null)
      return
    }
    if (picked.size > BOOK_MAX_COVER_BYTES) {
      setCoverFile(null)
      setCoverError('Thumbnail image must be 2 MB or smaller.')
      return
    }

    const detectedType = await detectImageTypeFromMagicBytes(picked)
    if (!detectedType) {
      setCoverFile(null)
      setCoverError('Invalid image. Only real JPG, PNG, or WebP files are allowed.')
      return
    }

    setProcessingCover(true)
    try {
      const { file: resized, previewUrl } = await resizeCoverToBookRatio(picked)
      setCoverFile(resized)
      setCoverPreviewUrl((prev) => {
        if (prev.startsWith('blob:')) URL.revokeObjectURL(prev)
        return previewUrl
      })
    } catch (err) {
      setCoverFile(null)
      setCoverError(
        err instanceof Error ? err.message : 'Could not process thumbnail image.'
      )
    } finally {
      setProcessingCover(false)
    }
  }

  async function onSubmit(data: BookFormValues) {
    setServerError('')
    setPdfError('')
    setCoverError('')

    if (!editing && !pdfFile) {
      setPdfError('Please select a PDF file.')
      return
    }
    if (!editing && !coverFile) {
      setCoverError('Please select a cover thumbnail image.')
      return
    }

    const bookId = editing?.id ?? uuidv4()
    const { coverPath: nextCoverPath, pdfPath: nextPdfPath } =
      buildBookStoragePaths(bookId)
    const uploadedPaths: string[] = []

    try {
      // Force-refresh ID token so Storage rules see the latest custom claims
      await auth.currentUser?.getIdToken(true)

      let finalCoverUrl = editing?.coverUrl ?? ''
      let finalCoverPath = editing?.coverPath ?? ''
      let finalPdfUrl = editing?.pdfUrl ?? ''
      let finalPdfPath = editing?.pdfPath ?? ''

      const totalSteps = (coverFile ? 1 : 0) + (pdfFile ? 1 : 0)
      let completedSteps = 0

      if (coverFile) {
        setUploadPct(0)
        finalCoverUrl = await uploadFileWithProgress(
          coverFile,
          nextCoverPath,
          (pct) => {
            const overall =
              totalSteps === 2 ? Math.round(pct * 0.25) : Math.round(pct)
            setUploadPct(overall)
          }
        )
        finalCoverPath = nextCoverPath
        uploadedPaths.push(nextCoverPath)
        completedSteps += 1
      }

      if (pdfFile) {
        if (completedSteps === 0) setUploadPct(0)
        finalPdfUrl = await uploadFileWithProgress(
          pdfFile,
          nextPdfPath,
          (pct) => {
            const overall =
              totalSteps === 2
                ? Math.round(25 + pct * 0.75)
                : Math.round(pct)
            setUploadPct(overall)
          }
        )
        finalPdfPath = nextPdfPath
        uploadedPaths.push(nextPdfPath)
      }

      if (editing) {
        await apiFetch(`/api/admin/books/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: data.title,
            description: data.description,
            displayOrder: data.displayOrder,
            published: data.published,
            ...(coverFile
              ? { coverUrl: finalCoverUrl, coverPath: finalCoverPath }
              : {}),
            ...(pdfFile
              ? { pdfUrl: finalPdfUrl, pdfPath: finalPdfPath }
              : {}),
          }),
        })
        await onSaved('Book updated.')
      } else {
        await apiFetch<{ id: string }>('/api/admin/books', {
          method: 'POST',
          body: JSON.stringify({
            bookId,
            title: data.title,
            description: data.description,
            coverUrl: finalCoverUrl,
            coverPath: finalCoverPath,
            pdfUrl: finalPdfUrl,
            pdfPath: finalPdfPath,
            published: data.published,
            displayOrder: data.displayOrder,
          }),
        })
        reset({
          title: '',
          description: '',
          displayOrder: 0,
          published: true,
        })
        setPdfFile(null)
        setCoverFile(null)
        setCoverPreviewUrl((prev) => {
          if (prev.startsWith('blob:')) URL.revokeObjectURL(prev)
          return ''
        })
        await onSaved('Book added to the Bookstore.')
      }
    } catch (err) {
      // Prevent orphan storage files if upload or database write failed partway
      await Promise.all(
        uploadedPaths.map((path) => deleteFile(path).catch(() => undefined))
      )
      setServerError(
        err instanceof Error ? err.message : 'Failed to save book. Please try again.'
      )
    } finally {
      setUploadPct(null)
    }
  }

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-deep-blue">
          {editing ? `Edit “${editing.title}”` : 'Add New Book'}
        </h2>
        {editing && (
          <Button variant="ghost" size="sm" onClick={onCancelEdit}>
            Cancel edit
          </Button>
        )}
      </div>

      <p className="mt-2 rounded-lab border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
        Only upload books you own or have permission to share.
      </p>

      <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Input
              label="Book Name"
              name="title"
              placeholder="e.g. Spoken English Lab Handbook"
              required
              error={errors.title?.message}
              register={register('title')}
            />
          </div>

          <Input
            label="Display Order"
            name="displayOrder"
            type="number"
            min={0}
            max={10000}
            placeholder="0"
            error={errors.displayOrder?.message}
            register={register('displayOrder')}
          />
        </div>

        {/* Description with 500-char counter */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="book-description"
              className="text-sm font-medium text-deep-blue"
            >
              Description<span className="ml-0.5 text-seat-reserved">*</span>
            </label>
            <span
              className={`text-xs font-medium ${
                descriptionValue.length > BOOK_MAX_DESCRIPTION_LENGTH
                  ? 'text-seat-reserved'
                  : 'text-gray-400'
              }`}
            >
              {descriptionValue.length} / {BOOK_MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
          <textarea
            id="book-description"
            rows={3}
            maxLength={BOOK_MAX_DESCRIPTION_LENGTH}
            placeholder="Short summary of what learners will get from this book..."
            className={`w-full rounded-lab border bg-lab-white px-4 py-2.5 text-deep-blue placeholder:text-gray-400 outline-none transition-colors focus:border-deep-blue ${
              errors.description ? 'border-seat-reserved' : 'border-gray-300'
            }`}
            {...register('description')}
          />
          {errors.description && (
            <p className="text-sm text-seat-reserved">
              {errors.description.message}
            </p>
          )}
        </div>

        {/* Cover & PDF Uploads */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Thumbnail upload + 2:3 preview */}
          <div className="flex flex-col gap-2">
            <label
              htmlFor="book-cover-input"
              className="text-sm font-medium text-deep-blue"
            >
              Cover Thumbnail (JPG, PNG or WebP, max 2 MB)
              {!editing && <span className="ml-0.5 text-seat-reserved">*</span>}
            </label>
            <input
              id="book-cover-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              onChange={handleCoverChange}
              className="block w-full text-sm text-gray-600 file:mr-4 file:rounded-lab file:border-0 file:bg-blue-light file:px-4 file:py-2 file:text-sm file:font-semibold file:text-electric-blue hover:file:bg-electric-blue/10"
            />
            <p className="text-xs text-gray-500">
              Automatically cropped &amp; compressed to a 2:3 book cover ratio.
              {editing && ' Leave empty to keep current cover.'}
            </p>
            {processingCover && (
              <p className="text-xs font-medium text-electric-blue">
                Resizing cover preview...
              </p>
            )}
            {coverError && (
              <p className="text-sm text-seat-reserved">{coverError}</p>
            )}
            {coverPreviewUrl && (
              <div className="mt-2 flex items-center gap-3">
                <div className="relative aspect-[2/3] w-24 overflow-hidden rounded-md border border-gray-200 bg-gray-100 shadow-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={coverPreviewUrl}
                    alt="Cover preview"
                    className="h-full w-full object-cover"
                  />
                </div>
                <span className="text-xs text-gray-500">
                  {coverFile
                    ? `Ready (${Math.round(coverFile.size / 1024)} KB, 600×900)`
                    : 'Current cover'}
                </span>
              </div>
            )}
          </div>

          {/* PDF upload */}
          <div className="flex flex-col gap-2">
            <label
              htmlFor="book-pdf-input"
              className="text-sm font-medium text-deep-blue"
            >
              Book PDF (PDF only, max 25 MB)
              {!editing && <span className="ml-0.5 text-seat-reserved">*</span>}
            </label>
            <input
              id="book-pdf-input"
              type="file"
              accept="application/pdf,.pdf"
              onChange={handlePdfChange}
              className="block w-full text-sm text-gray-600 file:mr-4 file:rounded-lab file:border-0 file:bg-blue-light file:px-4 file:py-2 file:text-sm file:font-semibold file:text-electric-blue hover:file:bg-electric-blue/10"
            />
            <p className="text-xs text-gray-500">
              Verified by file header signature, not extension only.
              {editing && ' Leave empty to keep current PDF.'}
            </p>
            {pdfError && <p className="text-sm text-seat-reserved">{pdfError}</p>}
            {pdfFile ? (
              <p className="text-xs font-medium text-electric-blue">
                Selected: {pdfFile.name} (
                {(pdfFile.size / (1024 * 1024)).toFixed(2)} MB)
              </p>
            ) : (
              editing && (
                <p className="text-xs text-gray-500">
                  Current PDF is stored safely. Upload a new PDF only to replace it.
                </p>
              )
            )}
          </div>
        </div>

        {/* Published / Hidden Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lab border border-blue-light bg-blue-light/30 px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-deep-blue">
              Visibility Status
            </p>
            <p className="text-xs text-gray-500">
              {publishedValue
                ? 'Published — visible to all visitors on /bookstore.'
                : 'Hidden — stored safely but inaccessible to visitors.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={publishedValue}
            onClick={() => setValue('published', !publishedValue)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold transition-colors ${
              publishedValue
                ? 'bg-green-600 text-white hover:bg-green-700'
                : 'bg-gray-300 text-gray-800 hover:bg-gray-400'
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                publishedValue ? 'bg-white' : 'bg-gray-600'
              }`}
            />
            {publishedValue ? 'Published' : 'Hidden'}
          </button>
        </div>

        {/* Upload progress bar */}
        {uploadPct !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-semibold text-electric-blue">
              <span>Uploading files...</span>
              <span>{uploadPct}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-blue-light">
              <div
                className="h-full rounded-full bg-electric-blue transition-all duration-150"
                style={{ width: `${uploadPct}%` }}
              />
            </div>
          </div>
        )}

        {serverError && (
          <p className="rounded-lab border border-seat-reserved/30 bg-red-50 px-3.5 py-2 text-sm text-seat-reserved">
            {serverError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            loading={isSubmitting || processingCover}
            disabled={isSubmitting || processingCover}
          >
            {editing ? 'Save Book Changes' : 'Upload & Save Book'}
          </Button>
          {editing && (
            <Button variant="ghost" onClick={onCancelEdit}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </Card>
  )
}
