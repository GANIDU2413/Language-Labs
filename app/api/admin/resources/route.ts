import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import {
  resourcePayloadSchema,
  validateLabIdsExist,
  validateLabTypeIds,
} from '@/lib/resourceServer'

export async function POST(request: Request) {
  try {
    const { uid, user, db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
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
    const docData: Record<string, unknown> = {
      type: d.type,
      title: d.title,
      ...(d.description ? { description: d.description } : {}),
      isFree: d.isFree,
      ...(!d.isFree
        ? {
            unlockWeek: d.unlockWeek,
            applyToAllLabTypes: Boolean(d.applyToAllLabTypes),
            labTypeIds: d.applyToAllLabTypes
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
      approvalStatus: 'approved',
      uploadedBy: uid,
      uploadedByName: user.fullName || 'Founder',
      uploadedByRole: 'admin',
      reviewedBy: uid,
      reviewedAt: nowTs,
      createdAt: nowTs,
    }

    const ref = await db.collection('resources').add(docData)
    return NextResponse.json({ id: ref.id }, { status: 201 })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
