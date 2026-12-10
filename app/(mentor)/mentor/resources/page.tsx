'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { apiFetch } from '@/lib/apiClient'
import { formatLabTypeSummary } from '@/lib/labTypes'
import { formatDate } from '@/lib/utils'
import ResourceUploadForm, {
  type ResourceFormLabOption,
  type ResourceSubmitPayload,
} from '@/components/resources/ResourceUploadForm'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import ErrorState from '@/components/ui/ErrorState'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { ResourceApprovalStatus, ResourceType } from '@/types'

interface MentorResourceItem {
  id: string
  type: ResourceType
  title: string
  description: string | null
  isFree: boolean
  unlockWeek: number | null
  applyToAllLabTypes: boolean
  labTypeIds: string[]
  scopedLabIds: string[]
  fileUrl: string | null
  youtubeUrl: string | null
  thumbnailUrl: string | null
  thumbnailImage: string | null
  content: string | null
  approvalStatus: ResourceApprovalStatus
  rejectionReason: string | null
  uploadedBy: string | null
  uploadedByName: string | null
  uploadedByRole: 'admin' | 'mentor' | null
  createdAtMillis: number
  reviewedAtMillis: number | null
}

interface MentorResourcesResponse {
  isAdmin: boolean
  myLabs: ResourceFormLabOption[]
  allLabs: ResourceFormLabOption[]
  labTypes: { id: string; name: string }[]
  resources: MentorResourceItem[]
}

const typeBadge: Record<ResourceType, string> = {
  pdf: '📄 PDF',
  youtube: '▶️ YouTube',
  text: '📝 Text',
}

function approvalBadge(status: ResourceApprovalStatus) {
  if (status === 'approved') {
    return <Badge variant="success">Approved</Badge>
  }
  if (status === 'rejected') {
    return <Badge variant="danger">Rejected</Badge>
  }
  return <Badge variant="warning">Pending Approval</Badge>
}

export default function MentorResourcesPage() {
  const { user, firebaseUser } = useAuth()
  const [data, setData] = useState<MentorResourcesResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetchError, setFetchError] = useState(false)
  const [editing, setEditing] = useState<MentorResourceItem | null>(null)
  const [deleting, setDeleting] = useState<MentorResourceItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const loadData = useCallback(async () => {
    try {
      setFetchError(false)
      const res = await apiFetch<MentorResourcesResponse>('/api/mentor/resources')
      setData(res)
    } catch {
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadData())
  }, [loadData])

  async function handleSubmitPayload(payload: ResourceSubmitPayload) {
    if (editing) {
      const res = await apiFetch<{
        success: boolean
        resource: MentorResourceItem
      }>(`/api/mentor/resources/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              resources: prev.resources.map((r) =>
                r.id === editing.id ? res.resource : r
              ),
            }
          : prev
      )
      setEditing(null)
      toast.success(
        data?.isAdmin
          ? 'Resource updated.'
          : 'Resource updated and resubmitted for Founder approval.'
      )
      return
    }

    const res = await apiFetch<{ id: string; resource: MentorResourceItem }>(
      '/api/mentor/resources',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    )
    setData((prev) =>
      prev
        ? { ...prev, resources: [res.resource, ...prev.resources] }
        : prev
    )
    toast.success(
      data?.isAdmin
        ? 'Resource published.'
        : 'Resource submitted for Founder approval!'
    )
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await apiFetch(`/api/mentor/resources/${deleting.id}`, {
        method: 'DELETE',
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              resources: prev.resources.filter((r) => r.id !== deleting.id),
            }
          : prev
      )
      setDeleting(null)
      toast.success('Resource deleted.')
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Delete failed. Please try again.'
      )
    } finally {
      setDeleteBusy(false)
    }
  }

  if (fetchError) {
    return (
      <div className="px-4 py-8 sm:px-8">
        <ErrorState onRetry={loadData} />
      </div>
    )
  }

  if (loading || !data) {
    return (
      <div className="flex justify-center px-4 py-20 sm:px-8">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  const isFounderMode = data.isAdmin
  const formLabs = isFounderMode ? data.allLabs : data.myLabs
  const labNameById = Object.fromEntries(
    formLabs.map((l) => [l.id, l.name])
  )
  const typeNamesById = Object.fromEntries(
    data.labTypes.map((lt) => [lt.id, lt.name])
  )
  const uid = firebaseUser?.uid ?? user?.uid ?? 'mentor'

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Upload Resources 📁</h1>
      <p className="mt-1 text-sm text-gray-500">
        {isFounderMode
          ? 'As Founder, your uploads are approved immediately.'
          : 'Upload materials for your assigned labs. Resources become visible to students after the Founder approves them.'}
      </p>

      <ResourceUploadForm
        key={editing?.id ?? 'new'}
        mode={isFounderMode ? 'admin' : 'mentor'}
        uploadPathPrefix={
          isFounderMode ? 'resources/pdfs' : `resources/mentors/${uid}`
        }
        labTypes={data.labTypes}
        labs={formLabs}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSubmitPayload={handleSubmitPayload}
      />

      <h2 className="mt-10 text-lg font-bold text-deep-blue">
        My Uploaded Resources
      </h2>
      {data.resources.length === 0 ? (
        <p className="mt-4 text-sm text-gray-400">
          You have not uploaded any resources yet.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Scope &amp; Week</th>
                <th className="px-4 py-3 font-medium">Approval</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {data.resources.map((resource) => {
                const scopedNames = (resource.scopedLabIds ?? [])
                  .map((id) => labNameById[id] ?? id)
                  .filter(Boolean)
                const canModify =
                  isFounderMode || resource.approvalStatus !== 'approved'
                return (
                  <tr
                    key={resource.id}
                    className="border-b border-blue-light/60 align-top"
                  >
                    <td className="px-4 py-3 font-medium text-deep-blue">
                      <div>{resource.title}</div>
                      {resource.approvalStatus === 'rejected' &&
                        resource.rejectionReason && (
                          <p className="mt-1 rounded bg-red-50 px-2.5 py-1 text-xs text-seat-reserved">
                            Rejection reason: {resource.rejectionReason}
                          </p>
                        )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="info">{typeBadge[resource.type]}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {resource.isFree ? (
                          <Badge variant="success">Free</Badge>
                        ) : (
                          <>
                            <Badge variant="warning">
                              Week {resource.unlockWeek ?? 1}
                            </Badge>
                            <Badge variant="info">
                              {formatLabTypeSummary(resource, typeNamesById)}
                            </Badge>
                          </>
                        )}
                        {scopedNames.map((name) => (
                          <Badge key={name} variant="info">
                            {name}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {approvalBadge(resource.approvalStatus)}
                    </td>
                    <td className="px-4 py-3 text-gray-500">
                      {resource.createdAtMillis
                        ? formatDate(new Date(resource.createdAtMillis))
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditing(resource)
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                          }}
                        >
                          Edit
                        </Button>
                        {canModify && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setDeleting(resource)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-sm text-center">
            <p className="text-3xl">🗑️</p>
            <h3 className="mt-2 font-bold text-deep-blue">
              Delete “{deleting.title}”?
            </h3>
            <p className="mt-2 text-sm text-gray-500">
              This removes the uploaded resource permanently.
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <Button
                variant="ghost"
                onClick={() => setDeleting(null)}
                disabled={deleteBusy}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={deleteBusy}
                onClick={confirmDelete}
              >
                Yes, Delete
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
