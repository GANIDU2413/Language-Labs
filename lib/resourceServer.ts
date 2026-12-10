import { z } from 'zod'
import { getEffectiveResourceApprovalStatus } from '@/lib/resources'
import { getYouTubeId } from '@/lib/utils'
import type { Resource } from '@/types'

export const resourcePayloadSchema = z
  .object({
    type: z.enum(['pdf', 'youtube', 'text']),
    title: z.string().trim().min(2, 'Title must be at least 2 characters'),
    description: z.string().trim().optional(),
    isFree: z.boolean(),
    unlockWeek: z.number().int().min(1).max(16).optional(),
    applyToAllLabTypes: z.boolean().optional(),
    labTypeIds: z.array(z.string().min(1)).optional(),
    scopedLabIds: z.array(z.string().min(1)).optional(),
    fileUrl: z.string().trim().optional(),
    youtubeUrl: z.string().trim().optional(),
    thumbnailUrl: z.string().trim().optional(),
    thumbnailImage: z.string().trim().optional(),
    content: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.isFree) {
      if (data.unlockWeek === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['unlockWeek'],
          message: 'Unlock week (1–16) is required for lab session resources.',
        })
      }
      if (
        data.applyToAllLabTypes !== true &&
        (!data.labTypeIds || data.labTypeIds.length === 0)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['labTypeIds'],
          message: 'Select at least one Lab Type or "All Lab Types".',
        })
      }
    }
    if (data.type === 'pdf' && !data.fileUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['fileUrl'],
        message: 'PDF file URL is required.',
      })
    }
    if (data.type === 'youtube' && !getYouTubeId(data.youtubeUrl ?? '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['youtubeUrl'],
        message: 'Enter a valid YouTube link.',
      })
    }
    if (data.type === 'text' && !data.content?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['content'],
        message: 'Post content is required.',
      })
    }
  })

export async function validateLabTypeIds(
  db: FirebaseFirestore.Firestore,
  labTypeIds: string[]
): Promise<boolean> {
  const unique = Array.from(new Set(labTypeIds))
  const snaps = await Promise.all(
    unique.map((id) => db.collection('labTypes').doc(id).get())
  )
  return snaps.every((s) => s.exists)
}

export async function validateLabIdsExist(
  db: FirebaseFirestore.Firestore,
  labIds: string[]
): Promise<boolean> {
  const unique = Array.from(new Set(labIds))
  const snaps = await Promise.all(
    unique.map((id) => db.collection('labs').doc(id).get())
  )
  return snaps.every((s) => s.exists)
}

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export function serializeResourceForPortal(r: Resource) {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    description: r.description ?? null,
    isFree: r.isFree,
    unlockWeek: r.unlockWeek ?? null,
    applyToAllLabTypes: Boolean(r.applyToAllLabTypes),
    labTypeIds: r.labTypeIds ?? [],
    scopedLabIds: r.scopedLabIds ?? [],
    fileUrl: r.fileUrl ?? null,
    youtubeUrl: r.youtubeUrl ?? null,
    thumbnailUrl: r.thumbnailUrl ?? null,
    thumbnailImage: r.thumbnailImage ?? null,
    content: r.content ?? null,
    approvalStatus: getEffectiveResourceApprovalStatus(r),
    rejectionReason: r.rejectionReason ?? null,
    uploadedBy: r.uploadedBy ?? null,
    uploadedByName: r.uploadedByName ?? null,
    uploadedByRole: r.uploadedByRole ?? null,
    createdAtMillis: toMillis(r.createdAt),
    reviewedAtMillis: toMillis(r.reviewedAt) || null,
  }
}
