import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { z } from 'zod'
import { requireAdminUser, serverErrorResponse } from '@/lib/firebase-admin'
import { isAllLabTypes, normalizeLabTypeName } from '@/lib/labTypes'
import type {
  Lab,
  LabType,
  Resource,
  TestQuestions,
  TestResult,
  User,
} from '@/types'

const createLabTypeSchema = z.object({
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

export interface LabTypeUsageCounts {
  labs: number
  resources: number
  testQuestions: number
  students: number
  testResults: number
  total: number
}

export async function computeLabTypeUsageMap(
  db: FirebaseFirestore.Firestore,
  typeIds: string[]
): Promise<Record<string, LabTypeUsageCounts>> {
  const usage: Record<string, LabTypeUsageCounts> = {}
  for (const id of typeIds) {
    usage[id] = {
      labs: 0,
      resources: 0,
      testQuestions: 0,
      students: 0,
      testResults: 0,
      total: 0,
    }
  }

  const [labsSnap, resourcesSnap, questionsSnap, usersSnap, resultsSnap] =
    await Promise.all([
      db.collection('labs').get(),
      db.collection('resources').get(),
      db.collection('testQuestions').get(),
      db.collection('users').where('role', '==', 'student').get(),
      db.collection('testResults').get(),
    ])

  for (const docSnap of labsSnap.docs) {
    const lab = docSnap.data() as Lab
    if (lab.labTypeId && usage[lab.labTypeId]) {
      usage[lab.labTypeId].labs++
      usage[lab.labTypeId].total++
    }
  }

  for (const docSnap of resourcesSnap.docs) {
    const res = docSnap.data() as Resource
    if (!res.isFree && !isAllLabTypes(res) && Array.isArray(res.labTypeIds)) {
      for (const tid of res.labTypeIds) {
        if (usage[tid]) {
          usage[tid].resources++
          usage[tid].total++
        }
      }
    }
  }

  for (const docSnap of questionsSnap.docs) {
    const bank = docSnap.data() as TestQuestions
    for (const rq of bank.reading ?? []) {
      if (!isAllLabTypes(rq) && Array.isArray(rq.labTypeIds)) {
        for (const tid of rq.labTypeIds) {
          if (usage[tid]) {
            usage[tid].testQuestions++
            usage[tid].total++
          }
        }
      }
    }
    for (const vq of bank.vocabulary ?? []) {
      if (!isAllLabTypes(vq) && Array.isArray(vq.labTypeIds)) {
        for (const tid of vq.labTypeIds) {
          if (usage[tid]) {
            usage[tid].testQuestions++
            usage[tid].total++
          }
        }
      }
    }
  }

  for (const docSnap of usersSnap.docs) {
    const u = docSnap.data() as User
    if (u.englishTestTypeId && usage[u.englishTestTypeId]) {
      usage[u.englishTestTypeId].students++
      usage[u.englishTestTypeId].total++
    }
  }

  for (const docSnap of resultsSnap.docs) {
    const r = docSnap.data() as TestResult
    if (r.englishTestTypeId && usage[r.englishTestTypeId]) {
      usage[r.englishTestTypeId].testResults++
      usage[r.englishTestTypeId].total++
    }
  }

  return usage
}

export async function GET(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const snap = await db.collection('labTypes').get()
    const labTypes = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as LabType)
      .sort((a, b) => a.name.localeCompare(b.name))

    const usageByTypeId = await computeLabTypeUsageMap(
      db,
      labTypes.map((t) => t.id)
    )

    return NextResponse.json({ labTypes, usageByTypeId })
  } catch (err) {
    return serverErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { db } = await requireAdminUser(request)
    const body = await request.json().catch(() => ({}))
    const parsed = createLabTypeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid Lab Type data' },
        { status: 400 }
      )
    }

    const cleanName = parsed.data.name.trim()
    const normalized = normalizeLabTypeName(cleanName)
    const existingSnap = await db.collection('labTypes').get()
    const duplicate = existingSnap.docs.find(
      (d) => normalizeLabTypeName((d.data() as LabType).name ?? '') === normalized
    )
    if (duplicate) {
      return NextResponse.json(
        { error: `A Lab Type named "${cleanName}" already exists.` },
        { status: 409 }
      )
    }

    const now = Timestamp.now()
    const cleanDescription = parsed.data.description?.trim()
    const payload = {
      name: cleanName,
      ...(cleanDescription ? { description: cleanDescription } : {}),
      createdAt: now,
      updatedAt: now,
    }
    const ref = await db.collection('labTypes').add(payload)

    return NextResponse.json(
      { labType: { id: ref.id, ...payload } },
      { status: 201 }
    )
  } catch (err) {
    return serverErrorResponse(err)
  }
}
