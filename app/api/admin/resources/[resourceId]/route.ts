import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  resourcePayloadSchema,
  validateLabIdsExist,
  validateLabTypeIds,
} from '@/lib/resourceServer'

interface RouteContext {
  params: Promise<{ resourceId: string }>
}

const approvalActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({
    action: z.literal('reject'),
    rejectionReason: z
      .string()
      .trim()
      .min(3, 'Provide a reason for rejecting this resource (at least 3 characters).'),
  }),
])

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { uid, db } = await requireAdminUser(request)
    const { resourceId } = await context.params
    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 })
    }

    const docRef = db.collection('resources').doc(resourceId)
    const existing = await docRef.get()
    if (!existing.exists) {
      return NextResponse.json({ error: 'Resource not found.' }, { status: 404 })
    }

    const body = await request.json().catch(() => ({}))

    if (
      body &&
      typeof body === 'object' &&
      'action' in body &&
      (body.action === 'approve' || body.action === 'reject')
    ) {
      const actionParsed = approvalActionSchema.safeParse(body)
      if (!actionParsed.success) {
        return NextResponse.json(
          {
            error:
              actionParsed.error.issues[0]?.message ??
              'Invalid approval request.',
          },
          { status: 400 }
        )
      }

      const nowTs = Timestamp.now()
      if (actionParsed.data.action === 'approve') {
        await docRef.update({
          approvalStatus: 'approved',
          rejectionReason: FieldValue.delete(),
          reviewedBy: uid,
          reviewedAt: nowTs,
        })
        return NextResponse.json({
          success: true,
          approvalStatus: 'approved',
        })
      }

      const reason = actionParsed.data.rejectionReason
      await docRef.update({
        approvalStatus: 'rejected',
        rejectionReason: reason,
        reviewedBy: uid,
        reviewedAt: nowTs,
      })
      return NextResponse.json({
        success: true,
        approvalStatus: 'rejected',
        rejectionReason: reason,
      })
    }

    const parsed = resourcePayloadSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid resource data' },
        { status: 400 }
      )
    }

    const d = parsed.data
    if (!d.isFree && d.applyToAllLabTypes !== true && d.labTypeIds?.length) {
      const valid = await validateLabTypeIds(db, d.labTypeIds)
      if (!valid) {
        return NextResponse.json(
          { error: 'One or more selected Lab Types do not exist.' },
          { status: 400 }
        )
      }
    }

    const uniqueScopedLabs = Array.from(new Set(d.scopedLabIds ?? []))
    if (!d.isFree && uniqueScopedLabs.length > 0) {
      const labsExist = await validateLabIdsExist(db, uniqueScopedLabs)
      if (!labsExist) {
        return NextResponse.json(
          { error: 'One or more selected Labs do not exist.' },
          { status: 400 }
        )
      }
    }

    const nowTs = Timestamp.now()
    const updateData: Record<string, unknown> = {
      type: d.type,
      title: d.title,
      description: d.description ? d.description : FieldValue.delete(),
      isFree: d.isFree,
      unlockWeek: d.isFree ? FieldValue.delete() : d.unlockWeek,
      applyToAllLabTypes: d.isFree
        ? FieldValue.delete()
        : Boolean(d.applyToAllLabTypes),
      labTypeIds: d.isFree
        ? FieldValue.delete()
        : d.applyToAllLabTypes
          ? []
          : Array.from(new Set(d.labTypeIds ?? [])),
      scopedLabIds:
        !d.isFree && uniqueScopedLabs.length > 0
          ? uniqueScopedLabs
          : FieldValue.delete(),
      fileUrl: d.type === 'pdf' && d.fileUrl ? d.fileUrl : FieldValue.delete(),
      youtubeUrl:
        d.type === 'youtube' && d.youtubeUrl ? d.youtubeUrl : FieldValue.delete(),
      thumbnailUrl:
        d.type === 'youtube' && d.thumbnailUrl
          ? d.thumbnailUrl
          : FieldValue.delete(),
      content: d.type === 'text' && d.content ? d.content : FieldValue.delete(),
      ...(d.thumbnailImage ? { thumbnailImage: d.thumbnailImage } : {}),
      approvalStatus: 'approved',
      rejectionReason: FieldValue.delete(),
      reviewedBy: uid,
      reviewedAt: nowTs,
    }

    await docRef.update(updateData)
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { resourceId } = await context.params
    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 })
    }

    await db.collection('resources').doc(resourceId).delete()
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
