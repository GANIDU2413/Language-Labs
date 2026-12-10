'use client'

import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { uploadFileWithProgress } from '@/lib/storage'
import { getAllowedLabTypeIdsForSelectedLabs } from '@/lib/resources'
import { getYouTubeId } from '@/lib/utils'
import LabTypeSelector from '@/components/admin/LabTypeSelector'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import type { ResourceType } from '@/types'

const resourceSchema = z
  .object({
    type: z.enum(['pdf', 'youtube', 'text']),
    title: z.string().min(2, 'Title must be at least 2 characters'),
    description: z.string().optional(),
    visibility: z.enum(['free', 'lab']),
    unlockWeek: z.preprocess(
      (v) => (v === '' || v === undefined ? undefined : v),
      z.coerce
        .number()
        .int()
        .min(1, 'Week must be 1–16')
        .max(16, 'Week must be 1–16')
        .optional()
    ),
    youtubeUrl: z.string().optional(),
    thumbnailUrl: z.string().optional(),
    content: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.visibility === 'lab' && data.unlockWeek === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['unlockWeek'],
        message: 'Choose the unlock week (1–16)',
      })
    }
    if (data.type === 'youtube' && !getYouTubeId(data.youtubeUrl ?? '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['youtubeUrl'],
        message: 'Enter a valid YouTube link',
      })
    }
    if (data.type === 'text' && !data.content?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['content'],
        message: 'Write the post content',
      })
    }
  })

type ResourceInput = z.input<typeof resourceSchema>
type ResourceForm = z.output<typeof resourceSchema>

export interface ResourceFormLabOption {
  id: string
  name: string
  status?: string
  labTypeId?: string | null
  labTypeName?: string | null
}

export interface ResourceFormEditingSeed {
  id: string
  type: ResourceType
  title: string
  description?: string | null
  isFree: boolean
  unlockWeek?: number | null
  applyToAllLabTypes?: boolean
  labTypeIds?: string[]
  scopedLabIds?: string[]
  fileUrl?: string | null
  youtubeUrl?: string | null
  thumbnailUrl?: string | null
  thumbnailImage?: string | null
  content?: string | null
}

export interface ResourceSubmitPayload {
  type: ResourceType
  title: string
  description?: string
  isFree: boolean
  unlockWeek?: number
  applyToAllLabTypes?: boolean
  labTypeIds?: string[]
  scopedLabIds?: string[]
  fileUrl?: string
  youtubeUrl?: string
  thumbnailUrl?: string
  content?: string
  thumbnailImage?: string
}

interface ResourceUploadFormProps {
  mode: 'admin' | 'mentor'
  uploadPathPrefix: string
  labTypes: { id: string; name: string }[]
  labs: ResourceFormLabOption[]
  editing: ResourceFormEditingSeed | null
  onCancelEdit: () => void
  onSubmitPayload: (payload: ResourceSubmitPayload) => Promise<void>
}

export default function ResourceUploadForm({
  mode,
  uploadPathPrefix,
  labTypes,
  labs,
  editing,
  onCancelEdit,
  onSubmitPayload,
}: ResourceUploadFormProps) {
  const isMentorMode = mode === 'mentor'

  const [selectedLabIds, setSelectedLabIds] = useState<string[]>(
    () => editing?.scopedLabIds ?? []
  )
  const [applyToAllLabTypes, setApplyToAllLabTypes] = useState<boolean>(() =>
    isMentorMode
      ? false
      : editing?.isFree
        ? true
        : (editing?.applyToAllLabTypes ?? true)
  )
  const [selectedLabTypeIds, setSelectedLabTypeIds] = useState<string[]>(() =>
    !editing || (editing.isFree && !isMentorMode)
      ? []
      : !isMentorMode && editing.applyToAllLabTypes !== false && (!editing.labTypeIds || editing.labTypeIds.length === 0)
        ? []
        : (editing.labTypeIds ?? [])
  )
  const [labError, setLabError] = useState('')
  const [labTypeError, setLabTypeError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState('')
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [serverError, setServerError] = useState('')

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ResourceInput, unknown, ResourceForm>({
    resolver: zodResolver(resourceSchema),
    defaultValues: {
      type: editing?.type ?? 'pdf',
      title: editing?.title ?? '',
      description: editing?.description ?? '',
      visibility: isMentorMode ? 'lab' : editing ? (editing.isFree ? 'free' : 'lab') : 'free',
      unlockWeek: editing?.unlockWeek ?? undefined,
      youtubeUrl: editing?.youtubeUrl ?? '',
      thumbnailUrl: editing?.thumbnailUrl ?? '',
      content: editing?.content ?? '',
    },
  })

  const type = watch('type')
  const visibility = isMentorMode ? 'lab' : watch('visibility')

  const allowedLabTypeIds = useMemo(() => {
    if (!isMentorMode) return null
    return new Set(getAllowedLabTypeIdsForSelectedLabs(labs, selectedLabIds))
  }, [isMentorMode, labs, selectedLabIds])

  const displayedLabTypes = useMemo(() => {
    if (!isMentorMode || !allowedLabTypeIds) return labTypes
    return labTypes.filter((lt) => allowedLabTypeIds.has(lt.id))
  }, [isMentorMode, allowedLabTypeIds, labTypes])

  function toggleLab(labId: string) {
    const exists = selectedLabIds.includes(labId)
    const nextLabIds = exists
      ? selectedLabIds.filter((id) => id !== labId)
      : [...selectedLabIds, labId]
    setSelectedLabIds(nextLabIds)
    setLabError('')

    if (isMentorMode) {
      const nextAllowed = new Set(
        getAllowedLabTypeIdsForSelectedLabs(labs, nextLabIds)
      )
      const pruned = selectedLabTypeIds.filter((id) => nextAllowed.has(id))
      if (pruned.length === 0 && nextAllowed.size === 1) {
        setSelectedLabTypeIds(Array.from(nextAllowed))
      } else {
        setSelectedLabTypeIds(pruned)
      }
      setApplyToAllLabTypes(false)
      setLabTypeError('')
    }
  }

  async function onSubmit(data: ResourceForm) {
    setServerError('')
    setFileError('')
    setLabError('')
    setLabTypeError('')

    const effectiveVisibility = isMentorMode ? 'lab' : data.visibility

    if (effectiveVisibility === 'lab') {
      if (isMentorMode) {
        if (selectedLabIds.length === 0) {
          setLabError('Select at least one of your assigned labs.')
          return
        }
        if (displayedLabTypes.length === 0) {
          setLabTypeError(
            'Your selected lab(s) do not have an assigned Lab Type yet. Ask the Founder to assign one first.'
          )
          return
        }
        if (selectedLabTypeIds.length === 0) {
          setLabTypeError('Select at least one Lab Type from your chosen labs.')
          return
        }
      } else if (!applyToAllLabTypes && selectedLabTypeIds.length === 0) {
        setLabTypeError('Select at least one Lab Type or "All Lab Types".')
        return
      }
    }

    if (data.type === 'pdf' && !file && !editing?.fileUrl) {
      setFileError('Choose a PDF file to upload')
      return
    }

    try {
      let fileUrl = editing?.fileUrl ?? undefined
      if (data.type === 'pdf' && file) {
        setUploadPct(0)
        fileUrl = await uploadFileWithProgress(
          file,
          `${uploadPathPrefix}/${Date.now()}-${file.name}`,
          setUploadPct
        )
        setUploadPct(null)
      }

      const randomMiniIndex = Math.floor(Math.random() * 11) + 1
      const randomThumbnailImage = `/images/mini-images/mini-c-${randomMiniIndex}.png`
      const isFree = effectiveVisibility === 'free'

      const payload: ResourceSubmitPayload = {
        type: data.type,
        title: data.title.trim(),
        ...(data.description?.trim()
          ? { description: data.description.trim() }
          : {}),
        isFree,
        ...(!isFree
          ? {
              unlockWeek: data.unlockWeek,
              applyToAllLabTypes: isMentorMode ? false : applyToAllLabTypes,
              labTypeIds:
                !isMentorMode && applyToAllLabTypes ? [] : selectedLabTypeIds,
              ...(selectedLabIds.length > 0
                ? { scopedLabIds: selectedLabIds }
                : {}),
            }
          : {}),
        ...(data.type === 'pdf' && fileUrl ? { fileUrl } : {}),
        ...(data.type === 'youtube'
          ? {
              youtubeUrl: data.youtubeUrl,
              ...(data.thumbnailUrl?.trim()
                ? { thumbnailUrl: data.thumbnailUrl.trim() }
                : {}),
            }
          : {}),
        ...(data.type === 'text' ? { content: data.content } : {}),
        ...(data.type === 'pdf' || data.type === 'text'
          ? {
              thumbnailImage: editing?.thumbnailImage || randomThumbnailImage,
            }
          : {}),
      }

      await onSubmitPayload(payload)
      if (!editing) {
        setSelectedLabIds([])
        setApplyToAllLabTypes(!isMentorMode)
        setSelectedLabTypeIds([])
        setFile(null)
        reset({
          type: 'pdf',
          visibility: isMentorMode ? 'lab' : 'free',
          title: '',
          description: '',
          unlockWeek: undefined,
          youtubeUrl: '',
          thumbnailUrl: '',
          content: '',
        })
      }
    } catch (err) {
      setUploadPct(null)
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not save the resource. Please try again.'
      setServerError(msg)
    }
  }

  const selectClass =
    'rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue outline-none focus:border-deep-blue'

  return (
    <Card className="mt-6 max-w-2xl">
      {editing && (
        <p className="mb-4 rounded-lab bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          ✏️ Editing “{editing.title}” —{' '}
          <button
            type="button"
            onClick={onCancelEdit}
            className="font-semibold underline"
          >
            cancel
          </button>
        </p>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="type" className="text-sm font-medium text-deep-blue">
            Resource Type
          </label>
          <select id="type" {...register('type')} className={selectClass}>
            <option value="pdf">PDF</option>
            <option value="youtube">YouTube Link</option>
            <option value="text">Text Post</option>
          </select>
        </div>

        <Input
          label="Title"
          name="title"
          placeholder="Week 1 — Everyday Greetings"
          required
          register={register('title')}
          error={errors.title?.message}
        />

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="description"
            className="text-sm font-medium text-deep-blue"
          >
            Description
          </label>
          <textarea
            id="description"
            rows={2}
            placeholder="A short note about this resource (optional)"
            {...register('description')}
            className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue placeholder:text-gray-400 outline-none focus:border-deep-blue"
          />
        </div>

        {/* Visibility */}
        {isMentorMode ? (
          <div className="rounded-lab border border-electric-blue/25 bg-blue-light/40 px-4 py-3 text-xs text-deep-blue">
            <p className="font-semibold">
              Lab Session — enrolled students in selected labs
            </p>
            <p className="mt-0.5 text-deep-blue/70">
              Mentor uploads are scoped to the assigned labs you choose below
              and stay <strong>Pending</strong> until approved by the Founder.
            </p>
          </div>
        ) : (
          <fieldset>
            <legend className="text-sm font-medium text-deep-blue">
              Visibility
            </legend>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:gap-6">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="radio"
                  value="free"
                  {...register('visibility')}
                  className="accent-electric-blue"
                />
                Free — visible to everyone
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="radio"
                  value="lab"
                  {...register('visibility')}
                  className="accent-electric-blue"
                />
                Lab Session — enrolled students only
              </label>
            </div>
            {visibility === 'free' && (
              <p className="mt-2 text-xs text-gray-500">
                {type === 'youtube' && (
                  <span>
                    🎬 <strong>Inside the Lab:</strong> Free YouTube links appear
                    exclusively under the homepage &ldquo;Inside the Lab&rdquo;
                    section.
                  </span>
                )}
                {type === 'pdf' && (
                  <span>
                    📄 <strong>Free Resources (1st Row):</strong> Free PDF
                    uploads appear exclusively in the 1st row of the homepage
                    &ldquo;Free Resources&rdquo; section.
                  </span>
                )}
                {type === 'text' && (
                  <span>
                    📝 <strong>Free Resources (2nd Row):</strong> Free text
                    posts appear exclusively in the 2nd row of the homepage
                    &ldquo;Free Resources&rdquo; section.
                  </span>
                )}
              </p>
            )}
          </fieldset>
        )}

        {visibility === 'lab' && (
          <>
            {/* Assigned / scoped labs selector */}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-deep-blue">
                {isMentorMode
                  ? 'Select Your Assigned Lab(s)'
                  : 'Limit to Specific Labs (Optional)'}{' '}
                {isMentorMode && <span className="text-seat-reserved">*</span>}
              </span>
              <div className="rounded-lab border border-gray-300 bg-lab-white p-3">
                {labs.length === 0 ? (
                  <p className="text-xs text-gray-500">
                    {isMentorMode
                      ? 'You have no assigned labs yet. You can upload resources once the Founder assigns you to a lab.'
                      : 'No labs created yet.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {labs.map((lab) => {
                      const checked = selectedLabIds.includes(lab.id)
                      return (
                        <label
                          key={lab.id}
                          className={`flex cursor-pointer items-start gap-2 rounded-lab border px-3 py-2 text-sm transition-colors ${
                            checked
                              ? 'border-electric-blue bg-blue-light/50 font-medium text-deep-blue'
                              : 'border-gray-200 text-gray-700 hover:border-electric-blue/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleLab(lab.id)}
                            className="mt-1 h-4 w-4 accent-electric-blue"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-deep-blue">
                              {lab.name}
                            </p>
                            <p className="text-xs text-gray-500">
                              {lab.labTypeName ?? 'No Lab Type'}
                            </p>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}
                {!isMentorMode && labs.length > 0 && (
                  <p className="mt-2 text-xs text-gray-500">
                    Leave all unchecked to make this available to every lab
                    matching the selected Lab Type(s).
                  </p>
                )}
              </div>
              {labError && (
                <p className="text-sm text-seat-reserved">{labError}</p>
              )}
            </div>

            <LabTypeSelector
              labTypes={displayedLabTypes}
              applyToAll={isMentorMode ? false : applyToAllLabTypes}
              selectedIds={selectedLabTypeIds}
              onChange={({ applyToAll, selectedIds }) => {
                setApplyToAllLabTypes(isMentorMode ? false : applyToAll)
                setSelectedLabTypeIds(selectedIds)
                setLabTypeError('')
              }}
              allowAllOption={!isMentorMode}
              emptyMessage={
                isMentorMode
                  ? selectedLabIds.length === 0
                    ? 'Select at least one of your assigned labs above to see matching Lab Types.'
                    : 'Your selected lab(s) have no Lab Type assigned yet. Ask the Founder to assign a Lab Type.'
                  : undefined
              }
              error={labTypeError}
            />

            <Input
              label="Unlock at Week"
              name="unlockWeek"
              type="number"
              placeholder="1–16"
              required
              register={register('unlockWeek')}
              error={errors.unlockWeek?.message}
            />
          </>
        )}

        {/* Type-specific fields */}
        {type === 'pdf' && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="file"
              className="text-sm font-medium text-deep-blue"
            >
              PDF File{' '}
              {editing?.fileUrl && (
                <span className="font-normal text-gray-400">
                  (leave empty to keep the current file)
                </span>
              )}
            </label>
            <input
              id="file"
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2 text-sm text-gray-600 file:mr-3 file:rounded-lab file:border-0 file:bg-electric-blue file:px-4 file:py-1.5 file:font-semibold file:text-lab-white"
            />
            {fileError && (
              <p className="text-sm text-seat-reserved">{fileError}</p>
            )}
            {uploadPct !== null && (
              <div className="mt-1">
                <div className="h-2 overflow-hidden rounded-full bg-blue-light">
                  <div
                    className="h-full rounded-full bg-electric-blue transition-[width]"
                    style={{ width: `${uploadPct}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Uploading… {uploadPct}%
                </p>
              </div>
            )}
          </div>
        )}

        {type === 'youtube' && (
          <>
            <Input
              label="YouTube URL"
              name="youtubeUrl"
              placeholder="https://www.youtube.com/watch?v=…"
              required
              register={register('youtubeUrl')}
              error={errors.youtubeUrl?.message}
            />
            <Input
              label="Thumbnail URL"
              name="thumbnailUrl"
              placeholder="Optional — auto-generated from the video if empty"
              register={register('thumbnailUrl')}
              error={errors.thumbnailUrl?.message}
            />
          </>
        )}

        {type === 'text' && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="content"
              className="text-sm font-medium text-deep-blue"
            >
              Post Content <span className="text-seat-reserved">*</span>
            </label>
            <textarea
              id="content"
              rows={6}
              placeholder="Write your post here…"
              {...register('content')}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue placeholder:text-gray-400 outline-none focus:border-deep-blue"
            />
            {errors.content && (
              <p className="text-sm text-seat-reserved">
                {errors.content.message}
              </p>
            )}
          </div>
        )}

        {serverError && (
          <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
            {serverError}
          </p>
        )}

        <Button
          type="submit"
          size="lg"
          loading={isSubmitting}
          disabled={isMentorMode && labs.length === 0}
        >
          {editing
            ? isMentorMode
              ? 'Resubmit for Approval'
              : 'Update Resource'
            : isMentorMode
              ? 'Submit for Approval'
              : 'Publish Resource'}
        </Button>
      </form>
    </Card>
  )
}
