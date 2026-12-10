import type { Firestore } from 'firebase-admin/firestore'
import type { Mentor, MentorProfile, UnifiedMentor, User } from '@/types'

export function buildFounderUnifiedMentor(params: {
  adminUser: Pick<User, 'uid' | 'email' | 'phone' | 'firstName' | 'lastName' | 'fullName' | 'disabled'>
  founderProfile?: MentorProfile | null
}): UnifiedMentor {
  const { adminUser, founderProfile } = params
  const firstName = founderProfile?.firstName || adminUser.firstName || 'Founder'
  const lastName = founderProfile?.lastName || adminUser.lastName || ''
  const name = `${firstName} ${lastName}`.trim() || adminUser.fullName || 'Founder'
  const experience =
    founderProfile?.experience?.trim() ||
    (founderProfile?.qualifications?.length
      ? founderProfile.qualifications.join(', ')
      : undefined)
  const whatsappNumber =
    founderProfile?.whatsappNumber?.trim() || adminUser.phone || undefined

  return {
    uid: adminUser.uid,
    role: 'admin',
    name,
    firstName,
    lastName,
    email: adminUser.email,
    whatsappNumber,
    experience,
    photoUrl: founderProfile?.photoUrl,
    active: !adminUser.disabled,
    isFounder: true,
  }
}

export function buildMentorUnifiedMentor(
  mentor: Pick<
    Mentor,
    | 'uid'
    | 'firstName'
    | 'lastName'
    | 'fullName'
    | 'email'
    | 'phone'
    | 'experience'
    | 'photoUrl'
    | 'active'
  >,
  user?: Pick<User, 'disabled'> | null
): UnifiedMentor {
  const active = mentor.active !== false && user?.disabled !== true
  const name =
    mentor.fullName || `${mentor.firstName} ${mentor.lastName}`.trim() || 'Mentor'

  return {
    uid: mentor.uid,
    role: 'mentor',
    name,
    firstName: mentor.firstName,
    lastName: mentor.lastName,
    email: mentor.email,
    whatsappNumber: mentor.phone || undefined,
    experience: mentor.experience || undefined,
    photoUrl: mentor.photoUrl,
    active,
    isFounder: false,
  }
}

/**
 * Single server-side Mentor Directory helper returning unified mentor records
 * for both Mentor accounts and the Founder (admin).
 */
export async function getMentorDirectory(
  db: Firestore,
  options: { activeOnly?: boolean } = {}
): Promise<UnifiedMentor[]> {
  const { activeOnly = false } = options

  const [adminUsersSnap, founderProfileSnap, mentorsSnap, mentorUsersSnap] =
    await Promise.all([
      db.collection('users').where('role', '==', 'admin').get(),
      db.collection('admins').doc('profile').get(),
      db.collection('mentors').get(),
      db.collection('users').where('role', '==', 'mentor').get(),
    ])

  const founderProfile = founderProfileSnap.exists
    ? (founderProfileSnap.data() as MentorProfile)
    : null

  const mentorUserByUid = new Map<string, User>()
  for (const docSnap of mentorUsersSnap.docs) {
    mentorUserByUid.set(docSnap.id, { ...(docSnap.data() as User), uid: docSnap.id })
  }

  const directory: UnifiedMentor[] = []

  for (const adminDoc of adminUsersSnap.docs) {
    const adminUser = { ...(adminDoc.data() as User), uid: adminDoc.id }
    const unifiedFounder = buildFounderUnifiedMentor({
      adminUser,
      founderProfile,
    })
    if (!activeOnly || unifiedFounder.active) {
      directory.push(unifiedFounder)
    }
  }

  const mentorEntries: UnifiedMentor[] = []
  for (const mentorDoc of mentorsSnap.docs) {
    const mentorData = { ...(mentorDoc.data() as Mentor), uid: mentorDoc.id }
    const unifiedMentor = buildMentorUnifiedMentor(
      mentorData,
      mentorUserByUid.get(mentorDoc.id) ?? null
    )
    if (!activeOnly || unifiedMentor.active) {
      mentorEntries.push(unifiedMentor)
    }
  }
  mentorEntries.sort((a, b) => a.name.localeCompare(b.name))

  return [...directory, ...mentorEntries]
}

/**
 * Look up a single mentor (or the Founder) by UID using the unified directory shape.
 */
export async function getUnifiedMentorById(
  db: Firestore,
  uid: string
): Promise<UnifiedMentor | null> {
  if (!uid) return null
  const userSnap = await db.collection('users').doc(uid).get()
  if (!userSnap.exists) return null

  const user = { ...(userSnap.data() as User), uid: userSnap.id }

  if (user.role === 'admin') {
    const founderProfileSnap = await db.collection('admins').doc('profile').get()
    const founderProfile = founderProfileSnap.exists
      ? (founderProfileSnap.data() as MentorProfile)
      : null
    return buildFounderUnifiedMentor({ adminUser: user, founderProfile })
  }

  if (user.role === 'mentor') {
    const mentorSnap = await db.collection('mentors').doc(uid).get()
    if (!mentorSnap.exists) return null
    const mentorData = { ...(mentorSnap.data() as Mentor), uid: mentorSnap.id }
    return buildMentorUnifiedMentor(mentorData, user)
  }

  return null
}
