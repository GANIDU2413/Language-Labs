import { NextResponse } from 'next/server'
import { requireEnrolledStudent, serverErrorResponse } from '@/lib/firebase-admin'
import { partitionResourcesForStudent } from '@/lib/labTypes'
import type { Lab, LabType, Resource } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

function currentWeekOf(startMillis: number): number {
  const days = Math.floor((Date.now() - startMillis) / (1000 * 60 * 60 * 24))
  if (days < 0) return 0
  return Math.min(Math.ceil((days + 1) / 7), 16)
}

export async function GET(request: Request) {
  try {
    const { user, db } = await requireEnrolledStudent(request)

    const [resourcesSnap, labSnap] = await Promise.all([
      db.collection('resources').get(),
      user.enrolledLabId
        ? db.collection('labs').doc(user.enrolledLabId).get()
        : Promise.resolve(null),
    ])

    const lab = labSnap?.exists
      ? ({ id: labSnap.id, ...labSnap.data() } as Lab)
      : null

    let bookedLabTypeName: string | null = null
    if (lab?.labTypeId) {
      const typeSnap = await db.collection('labTypes').doc(lab.labTypeId).get()
      if (typeSnap.exists) {
        bookedLabTypeName = (typeSnap.data() as LabType).name
      }
    }

    const startMillis = lab ? toMillis(lab.startDate) : 0
    const currentWeek = !lab
      ? 0
      : lab.status === 'completed'
        ? 16
        : Math.max(
            lab.currentWeek ?? 1,
            (lab.weekCompleted ?? 0) + 1,
            currentWeekOf(startMillis)
          )

    const allResources = resourcesSnap.docs.map(
      (d) => ({ id: d.id, ...d.data() }) as Resource
    )

    const { labResources, freeResources } = partitionResourcesForStudent(
      allResources,
      lab?.id ?? null,
      lab?.labTypeId ?? null
    )

    labResources.sort((a, b) => (a.unlockWeek ?? 1) - (b.unlockWeek ?? 1))
    freeResources.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))

    // Strip locked resource URLs/content on the server
    const serializedLabResources = labResources.map((r) => {
      const isLocked = (r.unlockWeek ?? 1) > currentWeek
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        type: r.type,
        isFree: false,
        unlockWeek: r.unlockWeek ?? 1,
        thumbnailUrl: r.thumbnailUrl,
        thumbnailImage: r.thumbnailImage,
        isLocked,
        createdAtMillis: toMillis(r.createdAt),
        ...(isLocked
          ? {}
          : {
              fileUrl: r.fileUrl,
              youtubeUrl: r.youtubeUrl,
              content: r.content,
            }),
      }
    })

    const serializedFreeResources = freeResources.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      type: r.type,
      isFree: true,
      fileUrl: r.fileUrl,
      youtubeUrl: r.youtubeUrl,
      thumbnailUrl: r.thumbnailUrl,
      thumbnailImage: r.thumbnailImage,
      content: r.content,
      isLocked: false,
      createdAtMillis: toMillis(r.createdAt),
    }))

    return NextResponse.json({
      lab: lab
        ? {
            id: lab.id,
            name: lab.name,
            labTypeId: lab.labTypeId ?? null,
            labTypeName: bookedLabTypeName,
            status: lab.status,
          }
        : null,
      currentWeek,
      labResources: serializedLabResources,
      freeResources: serializedFreeResources,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
