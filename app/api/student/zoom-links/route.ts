import { NextResponse } from 'next/server'
import { requireEnrolledStudent, serverErrorResponse } from '@/lib/firebase-admin'
import { toColomboDateString } from '@/lib/schedule'
import type { SessionZoomLink } from '@/types'

function toMillis(ts: unknown): number {
  if (!ts) return 0
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis()
  }
  return 0
}

export async function GET(request: Request) {
  try {
    const { user, db } = await requireEnrolledStudent(request)
    if (!user.enrolledLabId) {
      return NextResponse.json({ todayYmd: toColomboDateString(new Date()), links: [] })
    }

    const todayYmd = toColomboDateString(new Date())
    const snap = await db
      .collection('sessionZoomLinks')
      .where('labId', '==', user.enrolledLabId)
      .get()

    const links = snap.docs
      .map((d) => {
        const data = d.data() as Omit<SessionZoomLink, 'id'>
        return {
          id: d.id,
          labId: data.labId,
          sessionNumber: data.sessionNumber ?? null,
          sessionDate: data.sessionDate,
          zoomUrl: data.zoomUrl,
          note: data.note ?? null,
          updatedByName: data.updatedByName,
          version: data.version ?? 1,
          updatedAtMillis: toMillis(data.updatedAt),
        }
      })
      .filter((l) => l.sessionDate >= todayYmd)
      .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))

    return NextResponse.json({ todayYmd, links })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
