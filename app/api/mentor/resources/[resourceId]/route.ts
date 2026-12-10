import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import {
  getEffectiveResourceApprovalStatus,
  validateMentorResourceTargeting,
} from '@/lib/resources'
import {
  resourcePayloadSchema,
  serializeResourceForPortal,
  validateLabIdsExist,
  validateLabTypeIds,
} from '@/lib/resourceServer'
import type { Lab, Resource } from '@/types'

interface RouteContext {
  params: Promise<{ resourceId: string }>
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'
    const { resourceId } = await context.params

    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 })
    }

    const docRef = db.collection('resources').doc(resourceId)
    const existingSnap = await docRef.get()
    if (!existingSnap.exists) {
      return NextResponse.json({ error: 'Resource not found.' }, { status: 404 })
    }

    const existing = {
      id: existingSnap.id,
      ...(existingSnap.data() as Omit<Resource, 'id'>),
    } as Resource

    if (!isAdmin && existing.uploadedBy !== uid) {
      return NextResponse.json(
        { error: 'You can only edit resources you uploaded.' },
        { status: 403 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const parsed = resourcePayloadSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid resource data' },
        { status: 400 }
      )
    }

    const d = parsed.data
    const uniqueScopedLabs = Array.from(new Set(d.scopedLabIds ?? []))

    if (!isAdmin) {
      if (d.isFree) {
        return NextResponse.json(
          { error: 'Free public resources can only be published by the Founder.' },
          { status: 403 }
        )
      }

      const myLabsSnap = await db
        .collection('labs')
        .where('mentorId', '==', uid)
        .get()
      const mentorLabs = myLabsSnap.docs.map(
        (snap) => ({ id: snap.id, ...(snap.data() as Omit<Lab, 'id'>) }) as Lab
      )

      const targeting = validateMentorResourceTargeting({
        selectedLabIds: uniqueScopedLabs,
        applyToAllLabTypes: d.applyToAllLabTypes,
        labTypeIds: d.labTypeIds,
        mentorLabs,
      })
      if (!targeting.valid) {
        return NextResponse.json({ error: targeting.error }, { status: 400 })
      }
    } else if (!d.isFree && uniqueScopedLabs.length > 0) {
      const labsExist = await validateLabIdsExist(db, uniqueScopedLabs)
      if (!labsExist) {
        return NextResponse.json(
          { error: 'One or more selected Labs do not exist.' },
          { status: 400 }
        )
      }
    }

    if (!d.isFree && d.applyToAllLabTypes !== true && d.labTypeIds?.length) {
      const validTypes = await validateLabTypeIds(db, d.labTypeIds)
      if (!validTypes) {
        return NextResponse.json(
          { error: 'One or more selected Lab Types do not exist.' },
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
        : isAdmin
          ? Boolean(d.applyToAllLabTypes)
          : false,
      labTypeIds: d.isFree
        ? FieldValue.delete()
        : isAdmin && d.applyToAllLabTypes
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
      // Editing a mentor resource sends it back to Founder review
      approvalStatus: isAdmin ? 'approved' : 'pending',
      rejectionReason: FieldValue.delete(),
      reviewedBy: isAdmin ? uid : FieldValue.delete(),
      reviewedAt: isAdmin ? nowTs : FieldValue.delete(),
    }

    await docRef.update(updateData)
    const updatedSnap = await docRef.get()
    const resource = serializeResourceForPortal({
      id: updatedSnap.id,
      ...(updatedSnap.data() as Omit<Resource, 'id'>),
    } as Resource)

    return NextResponse.json({ success: true, resource })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'
    const { resourceId } = await context.params

    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 })
    }

    const docRef = db.collection('resources').doc(resourceId)
    const existingSnap = await docRef.get()
    if (!existingSnap.exists) {
      return NextResponse.json({ error: 'Resource not found.' }, { status: 404 })
    }

    const existing = {
      id: existingSnap.id,
      ...(existingSnap.data() as Omit<Resource, 'id'>),
    } as Resource

    if (!isAdmin) {
      if (existing.uploadedBy !== uid) {
        return NextResponse.json(
          { error: 'You can only delete resources you uploaded.' },
          { status: 403 }
        )
      }
      if (getEffectiveResourceApprovalStatus(existing) === 'approved') {
        return NextResponse.json(
          {
            error:
              'Approved resources are already visible to students. Ask the Founder to remove them.',
          },
          { status: 403 }
        )
      }
    }

    await docRef.delete()
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
