import { NextResponse } from 'next/server'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { normalizeLabTypeName } from '@/lib/labTypes'
import type { LabType } from '@/types'
import { computeLabTypeUsageMap } from '../route'

interface RouteContext {
  params: Promise<{ typeId: string }>
}

const updateLabTypeSchema = z.object({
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

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { typeId } = await context.params
    if (!typeId) {
      return NextResponse.json({ error: 'Missing typeId' }, { status: 400 })
    }

    const docRef = db.collection('labTypes').doc(typeId)
    const existing = await docRef.get()
    if (!existing.exists) {
      return NextResponse.json({ error: 'Lab Type not found.' }, { status: 404 })
    }

    const body = await request.json().catch(() => ({}))
    const parsed = updateLabTypeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid Lab Type data' },
        { status: 400 }
      )
    }

    const cleanName = parsed.data.name.trim()
    const normalized = normalizeLabTypeName(cleanName)
    const allSnap = await db.collection('labTypes').get()
    const duplicate = allSnap.docs.find(
      (d) =>
        d.id !== typeId &&
        normalizeLabTypeName((d.data() as LabType).name ?? '') === normalized
    )
    if (duplicate) {
      return NextResponse.json(
        { error: `Another Lab Type named "${cleanName}" already exists.` },
        { status: 409 }
      )
    }

    const now = Timestamp.now()
    const cleanDescription = parsed.data.description?.trim() ?? ''
    await docRef.update({
      name: cleanName,
      description: cleanDescription ? cleanDescription : FieldValue.delete(),
      updatedAt: now,
    })

    const updatedSnap = await docRef.get()
    return NextResponse.json({
      labType: { id: updatedSnap.id, ...updatedSnap.data() },
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { db } = await requireAdminUser(request)
    const { typeId } = await context.params
    if (!typeId) {
      return NextResponse.json({ error: 'Missing typeId' }, { status: 400 })
    }

    const docRef = db.collection('labTypes').doc(typeId)
    const existing = await docRef.get()
    if (!existing.exists) {
      return NextResponse.json({ error: 'Lab Type not found.' }, { status: 404 })
    }

    const usageMap = await computeLabTypeUsageMap(db, [typeId])
    const counts = usageMap[typeId]

    if (counts && counts.total > 0) {
      return NextResponse.json(
        {
          error: 'Cannot delete this Lab Type because it is currently in use.',
          inUse: true,
          counts,
        },
        { status: 409 }
      )
    }

    await docRef.delete()
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
