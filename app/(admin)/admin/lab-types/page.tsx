'use client'

import { useCallback, useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { apiFetch } from '@/lib/apiClient'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import Input from '@/components/ui/Input'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { LabType } from '@/types'

interface UsageCounts {
  labs: number
  resources: number
  testQuestions: number
  students: number
  testResults: number
  total: number
}

interface SerializedLabType {
  id: string
  name: string
  description?: string
}

const labTypeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Lab type name must be at least 2 characters')
    .max(60, 'Lab type name must be at most 60 characters'),
  description: z
    .string()
    .trim()
    .max(300, 'Description must be at most 300 characters')
    .optional(),
})

type LabTypeForm = z.infer<typeof labTypeSchema>

function UsageBreakdown({ counts }: { counts: UsageCounts }) {
  const rows: { label: string; count: number }[] = [
    { label: 'Labs', count: counts.labs },
    { label: 'Resources', count: counts.resources },
    { label: 'Test Questions', count: counts.testQuestions },
    { label: 'Students (English Test Type)', count: counts.students },
    { label: 'Test Results (English Test Type)', count: counts.testResults },
  ]
  return (
    <ul className="mt-2 space-y-1 text-left text-xs text-gray-600">
      {rows.map((row) => (
        <li key={row.label} className="flex items-center justify-between">
          <span>{row.label}</span>
          <span
            className={`font-bold ${
              row.count > 0 ? 'text-seat-reserved' : 'text-gray-400'
            }`}
          >
            {row.count}
          </span>
        </li>
      ))}
    </ul>
  )
}

export default function LabTypesPage() {
  const [labTypes, setLabTypes] = useState<SerializedLabType[] | null>(null)
  const [usageByTypeId, setUsageByTypeId] = useState<Record<string, UsageCounts>>({})
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState<SerializedLabType | null>(null)
  const [formError, setFormError] = useState('')
  const [deleting, setDeleting] = useState<SerializedLabType | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteBlockCounts, setDeleteBlockCounts] = useState<UsageCounts | null>(
    null
  )
  const [deleteError, setDeleteError] = useState('')

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<LabTypeForm>({
    resolver: zodResolver(labTypeSchema),
    defaultValues: { name: '', description: '' },
  })

  const loadLabTypes = useCallback(async () => {
    try {
      const data = await apiFetch<{
        labTypes: (LabType | SerializedLabType)[]
        usageByTypeId: Record<string, UsageCounts>
      }>('/api/admin/lab-types')
      setLoadError('')
      setLabTypes(
        data.labTypes.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
        }))
      )
      setUsageByTypeId(data.usageByTypeId ?? {})
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load Lab Types.'
      setLoadError(msg)
      setLabTypes([])
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadLabTypes())
  }, [loadLabTypes])

  function startEdit(type: SerializedLabType) {
    setEditing(type)
    setFormError('')
    reset({
      name: type.name,
      description: type.description ?? '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelEdit() {
    setEditing(null)
    setFormError('')
    reset({ name: '', description: '' })
  }

  async function onSubmit(data: LabTypeForm) {
    setFormError('')
    try {
      if (editing) {
        await apiFetch(`/api/admin/lab-types/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: data.name.trim(),
            description: data.description?.trim() ?? '',
          }),
        })
        toast.success(`Updated Lab Type "${data.name.trim()}".`)
      } else {
        await apiFetch('/api/admin/lab-types', {
          method: 'POST',
          body: JSON.stringify({
            name: data.name.trim(),
            description: data.description?.trim() || undefined,
          }),
        })
        toast.success(`Created Lab Type "${data.name.trim()}".`)
      }
      cancelEdit()
      await loadLabTypes()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save Lab Type.'
      setFormError(msg)
      toast.error(msg)
    }
  }

  function openDelete(type: SerializedLabType) {
    setDeleting(type)
    setDeleteError('')
    const currentUsage = usageByTypeId[type.id]
    setDeleteBlockCounts(
      currentUsage && currentUsage.total > 0 ? currentUsage : null
    )
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await apiFetch(`/api/admin/lab-types/${deleting.id}`, {
        method: 'DELETE',
      })
      toast.success(`Deleted Lab Type "${deleting.name}".`)
      setDeleting(null)
      await loadLabTypes()
    } catch (err: unknown) {
      const apiErr = err as {
        message?: string
        data?: { inUse?: boolean; counts?: UsageCounts }
      }
      if (apiErr?.data?.inUse && apiErr.data.counts) {
        setDeleteBlockCounts(apiErr.data.counts)
      }
      const msg = apiErr?.message || 'Delete failed. Please try again.'
      setDeleteError(msg)
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Lab Types 🏷️</h1>
      <p className="mt-1 text-sm text-gray-500">
        Create and manage Lab Types for labs, placement test sections, and lab resources.
      </p>

      {loadError && (
        <div className="mt-6 max-w-2xl rounded-lab border border-red-200 bg-red-50 px-4 py-3 text-sm text-seat-reserved">
          {loadError}
        </div>
      )}

      {/* Create / Edit Form */}
      <Card className="mt-6 max-w-2xl">
        <h2 className="font-bold text-deep-blue">
          {editing ? `Edit “${editing.name}”` : 'Add New Lab Type'}
        </h2>
        <p className="mt-0.5 text-xs text-gray-500">
          Names must be unique. Issued certificates preserve their original type name even if renamed later.
        </p>

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="mt-4 flex flex-col gap-4"
        >
          <Input
            label="Lab Type Name"
            name="name"
            placeholder="e.g. Spoken English, IELTS Preparation, Business English"
            required
            register={register('name')}
            error={errors.name?.message}
          />

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="description"
              className="text-sm font-medium text-deep-blue"
            >
              Description <span className="font-normal text-gray-400">(optional)</span>
            </label>
            <textarea
              id="description"
              rows={2}
              placeholder="Short description of who this lab type is designed for"
              {...register('description')}
              className="rounded-lab border border-gray-300 bg-lab-white px-4 py-2.5 text-deep-blue placeholder:text-gray-400 outline-none focus:border-deep-blue"
            />
            {errors.description && (
              <p className="text-sm text-seat-reserved">
                {errors.description.message}
              </p>
            )}
          </div>

          {formError && (
            <p className="rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
              {formError}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={isSubmitting}>
              {editing ? 'Update Lab Type' : 'Create Lab Type'}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="ghost"
                onClick={cancelEdit}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
      </Card>

      {/* List */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">Existing Lab Types</h2>
      {!labTypes ? (
        <div className="flex justify-center py-12">
          <LoadingSpinner size="md" />
        </div>
      ) : labTypes.length === 0 ? (
        <Card className="mt-4 max-w-2xl text-center">
          <p className="text-3xl">🏷️</p>
          <p className="mt-2 font-semibold text-deep-blue">No Lab Types yet</p>
          <p className="mt-1 text-sm text-gray-500">
            Create your first Lab Type above before creating new labs or letting students start the level test.
          </p>
        </Card>
      ) : (
        <div className="mt-4 grid max-w-4xl grid-cols-1 gap-4 md:grid-cols-2">
          {labTypes.map((type) => {
            const usage = usageByTypeId[type.id]
            const inUse = Boolean(usage && usage.total > 0)
            return (
              <Card key={type.id} className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-lg font-bold text-deep-blue">
                      {type.name}
                    </h3>
                    <Badge variant={inUse ? 'info' : 'success'}>
                      {inUse ? `${usage.total} in use` : 'Unused'}
                    </Badge>
                  </div>
                  {type.description && (
                    <p className="mt-1.5 text-sm text-gray-600">
                      {type.description}
                    </p>
                  )}
                  {usage && (
                    <div className="mt-3 rounded-lab bg-blue-light/40 px-3 py-2">
                      <p className="text-xs font-semibold text-deep-blue">
                        Usage breakdown
                      </p>
                      <UsageBreakdown counts={usage} />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 border-t border-blue-light pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => startEdit(type)}
                  >
                    ✏️ Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => openDelete(type)}
                  >
                    🗑️ Delete
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Delete Modal */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md text-center">
            <p className="text-3xl">{deleteBlockCounts ? '🚫' : '🗑️'}</p>
            <h3 className="mt-2 font-bold text-deep-blue">
              {deleteBlockCounts
                ? `Cannot Delete “${deleting.name}”`
                : `Delete “${deleting.name}”?`}
            </h3>

            {deleteBlockCounts ? (
              <div className="mt-3 rounded-lab bg-red-50 p-4 text-left">
                <p className="text-sm font-medium text-seat-reserved">
                  This Lab Type is currently in use and cannot be deleted. Remove or reassign these references first:
                </p>
                <div className="mt-2 rounded-lab bg-white p-3">
                  <UsageBreakdown counts={deleteBlockCounts} />
                </div>
              </div>
            ) : (
              <p className="mt-2 text-sm text-gray-500">
                This permanently removes the Lab Type. Existing issued certificates will retain their saved type name.
              </p>
            )}

            {deleteError && !deleteBlockCounts && (
              <p className="mt-3 rounded-lab bg-red-50 px-4 py-3 text-sm text-seat-reserved">
                {deleteError}
              </p>
            )}

            <div className="mt-5 flex justify-center gap-3">
              <Button
                variant="ghost"
                onClick={() => setDeleting(null)}
                disabled={deleteBusy}
              >
                {deleteBlockCounts ? 'Close' : 'Cancel'}
              </Button>
              {!deleteBlockCounts && (
                <Button
                  variant="danger"
                  loading={deleteBusy}
                  onClick={confirmDelete}
                >
                  Yes, Delete
                </Button>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
