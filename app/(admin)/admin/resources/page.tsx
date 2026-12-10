'use client'

import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '@/lib/apiClient'
import { getCollection } from '@/lib/firestore'
import { formatLabTypeSummary } from '@/lib/labTypes'
import { getEffectiveResourceApprovalStatus } from '@/lib/resources'
import { formatDate } from '@/lib/utils'
import ResourceUploadForm, {
  type ResourceFormLabOption,
  type ResourceSubmitPayload,
} from '@/components/resources/ResourceUploadForm'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card from '@/components/ui/Card'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { toast } from '@/hooks/useToast'
import type { Lab, LabType, Resource, ResourceType } from '@/types'

const typeBadge: Record<ResourceType, string> = {
  pdf: '📄 PDF',
  youtube: '▶️ YouTube',
  text: '📝 Text',
}

function approvalBadge(resource: Resource) {
  const status = getEffectiveResourceApprovalStatus(resource)
  if (status === 'pending') {
    return <Badge variant="warning">Pending Approval</Badge>
  }
  if (status === 'rejected') {
    return <Badge variant="danger">Rejected</Badge>
  }
  return <Badge variant="success">Approved</Badge>
}

export default function UploadResourcesPage() {
  const [resources, setResources] = useState<Resource[] | null>(null)
  const [labTypes, setLabTypes] = useState<LabType[]>([])
  const [labs, setLabs] = useState<ResourceFormLabOption[]>([])
  const [editing, setEditing] = useState<Resource | null>(null)
  const [deleting, setDeleting] = useState<Resource | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<Resource | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')
  const [rejectError, setRejectError] = useState('')

  const loadAll = useCallback(async () => {
    try {
      const [allResources, allTypes, allLabs] = await Promise.all([
        getCollection<Resource>('resources'),
        getCollection<LabType>('labTypes'),
        getCollection<Lab>('labs'),
      ])
      const sortedTypes = allTypes.sort((a, b) => a.name.localeCompare(b.name))
      const typeMap = new Map(sortedTypes.map((t) => [t.id, t.name]))

      setResources(
        allResources.sort((a, b) => {
          const aTime = a.createdAt?.toMillis?.() ?? 0
          const bTime = b.createdAt?.toMillis?.() ?? 0
          return bTime - aTime
        })
      )
      setLabTypes(sortedTypes)
      setLabs(
        allLabs
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((l) => ({
            id: l.id,
            name: l.name,
            status: l.status,
            labTypeId: l.labTypeId ?? null,
            labTypeName: l.labTypeId ? (typeMap.get(l.labTypeId) ?? null) : null,
          }))
      )
    } catch {
      setResources([])
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(() => loadAll())
  }, [loadAll])

  const typeNamesById = Object.fromEntries(labTypes.map((t) => [t.id, t.name]))
  const labNamesById = Object.fromEntries(labs.map((l) => [l.id, l.name]))

  async function handleSubmitPayload(payload: ResourceSubmitPayload) {
    if (editing) {
      await apiFetch(`/api/admin/resources/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      toast.success('Resource updated.')
      setEditing(null)
    } else {
      await apiFetch<{ id: string }>('/api/admin/resources', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      toast.success('Resource published.')
    }
    await loadAll()
  }

  async function handleApprove(resource: Resource) {
    setReviewingId(resource.id)
    try {
      await apiFetch(`/api/admin/resources/${resource.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'approve' }),
      })
      toast.success(`Approved “${resource.title}”.`)
      await loadAll()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not approve resource.'
      )
    } finally {
      setReviewingId(null)
    }
  }

  async function confirmReject() {
    if (!rejecting) return
    const trimmed = rejectionReason.trim()
    if (trimmed.length < 3) {
      setRejectError('Provide a short reason for rejecting this resource.')
      return
    }
    setReviewingId(rejecting.id)
    setRejectError('')
    try {
      await apiFetch(`/api/admin/resources/${rejecting.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'reject', rejectionReason: trimmed }),
      })
      toast.success(`Rejected “${rejecting.title}”.`)
      setRejecting(null)
      setRejectionReason('')
      await loadAll()
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not reject resource.'
      setRejectError(msg)
      toast.error(msg)
    } finally {
      setReviewingId(null)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await apiFetch(`/api/admin/resources/${deleting.id}`, {
        method: 'DELETE',
      })
      setResources(
        (current) => current?.filter((r) => r.id !== deleting.id) ?? null
      )
      setDeleting(null)
      toast.success('Resource deleted.')
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Delete failed. Please try again.'
      toast.error(msg)
    } finally {
      setDeleteBusy(false)
    }
  }

  const pendingResources =
    resources?.filter(
      (r) => getEffectiveResourceApprovalStatus(r) === 'pending'
    ) ?? []

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-bold text-deep-blue">Upload Resources 📁</h1>
      <p className="mt-1 text-sm text-gray-500">
        Publish free materials for everyone or week-locked content for enrolled
        students, and review mentor resource submissions.
      </p>

      {/* Pending Mentor Submissions Queue */}
      {pendingResources.length > 0 && (
        <Card className="mt-6 border-amber-300 bg-amber-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-lg font-bold text-deep-blue">
                Pending Mentor Approvals
              </h2>
              <p className="text-xs text-deep-blue/70">
                Hidden from students until you approve or reject each upload.
              </p>
            </div>
            <Badge variant="warning">
              {pendingResources.length} Pending
            </Badge>
          </div>

          <div className="space-y-3">
            {pendingResources.map((r) => {
              const scopedNames = (r.scopedLabIds ?? [])
                .map((id) => labNamesById[id] ?? id)
                .filter(Boolean)
              return (
                <div
                  key={r.id}
                  className="flex flex-col gap-3 rounded-lab border border-amber-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-deep-blue">
                        {r.title}
                      </span>
                      <Badge variant="info">{typeBadge[r.type]}</Badge>
                      <Badge variant="warning">Week {r.unlockWeek ?? 1}</Badge>
                      <Badge variant="info">
                        {formatLabTypeSummary(r, typeNamesById)}
                      </Badge>
                    </div>
                    {r.description && (
                      <p className="text-xs text-gray-600">{r.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                      <span>
                        Uploaded by{' '}
                        <strong>{r.uploadedByName ?? 'Mentor'}</strong>
                      </span>
                      {scopedNames.length > 0 && (
                        <span>· Scoped to: {scopedNames.join(', ')}</span>
                      )}
                      {r.type === 'pdf' && r.fileUrl && (
                        <a
                          href={r.fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-electric-blue hover:underline"
                        >
                          Preview PDF ↗
                        </a>
                      )}
                      {r.type === 'youtube' && r.youtubeUrl && (
                        <a
                          href={r.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-electric-blue hover:underline"
                        >
                          Preview Video ↗
                        </a>
                      )}
                    </div>
                    {r.type === 'text' && r.content && (
                      <p className="mt-1 line-clamp-2 rounded bg-blue-light/40 px-3 py-1.5 text-xs text-deep-blue/80">
                        {r.content}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      loading={reviewingId === r.id}
                      onClick={() => handleApprove(r)}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={reviewingId === r.id}
                      onClick={() => {
                        setRejecting(r)
                        setRejectionReason('')
                        setRejectError('')
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* Upload / Edit Form */}
      <ResourceUploadForm
        key={editing?.id ?? 'new'}
        mode="admin"
        uploadPathPrefix="resources/pdfs"
        labTypes={labTypes}
        labs={labs}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSubmitPayload={handleSubmitPayload}
      />

      {/* Existing resources */}
      <h2 className="mt-10 text-lg font-bold text-deep-blue">All Resources</h2>
      {!resources ? (
        <div className="flex justify-center py-10">
          <LoadingSpinner size="md" />
        </div>
      ) : resources.length === 0 ? (
        <p className="mt-4 text-sm text-gray-400">No resources uploaded yet.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lab bg-lab-white shadow-sm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-blue-light text-gray-500">
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Access &amp; Scope</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {resources.map((resource) => {
                const status = getEffectiveResourceApprovalStatus(resource)
                const scopedNames = (resource.scopedLabIds ?? [])
                  .map((id) => labNamesById[id] ?? id)
                  .filter(Boolean)
                return (
                  <tr
                    key={resource.id}
                    className="border-b border-blue-light/60 align-top"
                  >
                    <td className="px-4 py-3 font-medium text-deep-blue">
                      <div className="flex items-center gap-2.5">
                        {resource.thumbnailImage && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resource.thumbnailImage}
                            alt=""
                            className="h-8 w-6 object-contain shrink-0 drop-shadow-xs"
                          />
                        )}
                        <div>
                          <span>{resource.title}</span>
                          {resource.uploadedByName && (
                            <p className="text-xs font-normal text-gray-500">
                              By {resource.uploadedByName}
                            </p>
                          )}
                          {status === 'rejected' && resource.rejectionReason && (
                            <p className="mt-1 text-xs font-normal text-seat-reserved">
                              Reason: {resource.rejectionReason}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="info">{typeBadge[resource.type]}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {resource.isFree ? (
                        resource.type === 'youtube' ? (
                          <Badge variant="success">Free • Inside the Lab</Badge>
                        ) : resource.type === 'pdf' ? (
                          <Badge variant="success">Free • Row 1 (PDF)</Badge>
                        ) : (
                          <Badge variant="success">Free • Row 2 (Text)</Badge>
                        )
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="warning">
                            Week {resource.unlockWeek}
                          </Badge>
                          <Badge variant="info">
                            {formatLabTypeSummary(resource, typeNamesById)}
                          </Badge>
                          {scopedNames.map((name) => (
                            <Badge key={name} variant="info">
                              {name}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">{approvalBadge(resource)}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {resource.createdAt?.toDate
                        ? formatDate(resource.createdAt.toDate())
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        {status !== 'approved' && (
                          <Button
                            size="sm"
                            loading={reviewingId === resource.id}
                            onClick={() => handleApprove(resource)}
                          >
                            Approve
                          </Button>
                        )}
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
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setDeleting(resource)}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Reject with reason modal */}
      {rejecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-md">
            <h3 className="text-lg font-bold text-deep-blue">
              Reject “{rejecting.title}”
            </h3>
            <p className="mt-1 text-xs text-gray-500">
              Let the mentor know why this resource needs changes before approval.
            </p>
            <textarea
              rows={3}
              value={rejectionReason}
              onChange={(e) => {
                setRejectionReason(e.target.value)
                setRejectError('')
              }}
              placeholder="Write a clear rejection reason…"
              className="mt-4 w-full rounded-lab border border-gray-300 bg-lab-white px-3.5 py-2.5 text-sm text-deep-blue outline-none focus:border-deep-blue"
            />
            {rejectError && (
              <p className="mt-2 text-xs text-seat-reserved">{rejectError}</p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button
                variant="ghost"
                onClick={() => {
                  setRejecting(null)
                  setRejectionReason('')
                  setRejectError('')
                }}
                disabled={reviewingId === rejecting.id}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={reviewingId === rejecting.id}
                onClick={confirmReject}
              >
                Confirm Reject
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Delete confirmation */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-deep-blue/60 px-4">
          <Card className="w-full max-w-sm text-center">
            <p className="text-3xl">🗑️</p>
            <h3 className="mt-2 font-bold text-deep-blue">
              Delete “{deleting.title}”?
            </h3>
            <p className="mt-2 text-sm text-gray-500">
              Students will no longer see this resource. This cannot be undone.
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
