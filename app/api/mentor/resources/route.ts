import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireMentorOrAdmin, serverErrorResponse } from '@/lib/firebase-admin'
import { validateMentorResourceTargeting } from '@/lib/resources'
import {
  resourcePayloadSchema,
  serializeResourceForPortal,
  validateLabIdsExist,
  validateLabTypeIds,
} from '@/lib/resourceServer'
import type { Lab, LabType, Resource } from '@/types'

export async function GET(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'

    const [myLabsSnap, allLabsSnap, labTypesSnap, myResourcesSnap] =
      await Promise.all([
        db.collection('labs').where('mentorId', '==', uid).get(),
        isAdmin ? db.collection('labs').get() : Promise.resolve(null),
        db.collection('labTypes').get(),
        db.collection('resources').where('uploadedBy', '==', uid).get(),
      ])

    const labTypes = labTypesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LabType, 'id'>) }) as LabType)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((lt) => ({ id: lt.id, name: lt.name }))

    const typeNameById = new Map(labTypes.map((t) => [t.id, t.name]))

    const serializeLab = (d: FirebaseFirestore.QueryDocumentSnapshot) => {
      const l = { id: d.id, ...(d.data() as Omit<Lab, 'id'>) } as Lab
      return {
        id: l.id,
        name: l.name,
        status: l.status,
        schedule: l.schedule,
        labTypeId: l.labTypeId ?? null,
        labTypeName: l.labTypeId ? (typeNameById.get(l.labTypeId) ?? null) : null,
      }
    }

    const myLabs = myLabsSnap.docs
      .map(serializeLab)
      .sort((a, b) => a.name.localeCompare(b.name))

    const allLabs = allLabsSnap
      ? allLabsSnap.docs.map(serializeLab).sort((a, b) => a.name.localeCompare(b.name))
      : myLabs

    const resources = myResourcesSnap.docs
      .map((d) =>
        serializeResourceForPortal({
          id: d.id,
          ...(d.data() as Omit<Resource, 'id'>),
        } as Resource)
      )
      .sort((a, b) => b.createdAtMillis - a.createdAtMillis)

    return NextResponse.json({
      isAdmin,
      myLabs,
      allLabs,
      labTypes,
      resources,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireMentorOrAdmin(request)
    const isAdmin = user.role === 'admin'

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
    const approvalStatus = isAdmin ? 'approved' : 'pending'
    const uploaderName = user.fullName || user.email

    const docData: Record<string, unknown> = {
      type: d.type,
      title: d.title,
      ...(d.description ? { description: d.description } : {}),
      isFree: d.isFree,
      ...(!d.isFree
        ? {
            unlockWeek: d.unlockWeek,
            applyToAllLabTypes: isAdmin ? Boolean(d.applyToAllLabTypes) : false,
            labTypeIds:
              isAdmin && d.applyToAllLabTypes
                ? []
                : Array.from(new Set(d.labTypeIds ?? [])),
            ...(uniqueScopedLabs.length > 0
              ? { scopedLabIds: uniqueScopedLabs }
              : {}),
          }
        : {}),
      ...(d.type === 'pdf' && d.fileUrl ? { fileUrl: d.fileUrl } : {}),
      ...(d.type === 'youtube'
        ? {
            youtubeUrl: d.youtubeUrl,
            ...(d.thumbnailUrl ? { thumbnailUrl: d.thumbnailUrl } : {}),
          }
        : {}),
      ...(d.type === 'text' && d.content ? { content: d.content } : {}),
      ...(d.thumbnailImage ? { thumbnailImage: d.thumbnailImage } : {}),
      approvalStatus,
      uploadedBy: uid,
      uploadedByName: uploaderName,
      uploadedByRole: isAdmin ? 'admin' : 'mentor',
      ...(isAdmin ? { reviewedBy: uid, reviewedAt: nowTs } : {}),
      createdAt: nowTs,
    }

    const ref = await db.collection('resources').add(docData)
    const createdSnap = await ref.get()
    const resource = serializeResourceForPortal({
      id: createdSnap.id,
      ...(createdSnap.data() as Omit<Resource, 'id'>),
    } as Resource)

    return NextResponse.json({ id: ref.id, resource }, { status: 201 })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
