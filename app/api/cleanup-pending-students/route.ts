import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import {
  deleteFirebaseAuthUser,
  getAdminFirestore,
  serverErrorResponse,
} from '@/lib/firebase-admin'
import type { User } from '@/types'

const RETENTION_DAYS = 7

/**
 * Hard-delete students who registered but never enrolled within 7 days
 * (business rule). Called by a cron job, or from the admin panel's
 * "Run Cleanup" button.
 */
export async function POST() {
  try {
    const db = getAdminFirestore()
    const cutoff = Timestamp.fromDate(
      new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000)
    )

    const pendingSnap = await db
      .collection('users')
      .where('status', '==', 'pending')
      .get()
    const stale = pendingSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as User & { id: string })
      .filter((u) => u.createdAt.toMillis() <= cutoff.toMillis())

    let deletedUsers = 0
    let deletedBookings = 0

    for (const user of stale) {
      await deleteFirebaseAuthUser(user.id).catch(() => {})
      const bookingsSnap = await db
        .collection('bookings')
        .where('studentId', '==', user.id)
        .get()
      for (const booking of bookingsSnap.docs) {
        await booking.ref.delete()
        deletedBookings++
      }
      await db.collection('users').doc(user.id).delete()
      deletedUsers++
    }

    return NextResponse.json({
      success: true,
      deletedUsers,
      deletedBookings,
    })
  } catch (err) {
    return serverErrorResponse(err)
  }
}
