import type { Resource, ResourceApprovalStatus } from '@/types'

/**
 * Legacy and admin-created resources without an explicit `approvalStatus`
 * are treated as `'approved'`. Only `'approved'` resources are visible to
 * students and the public site.
 */
export function getEffectiveResourceApprovalStatus(
  resource: Pick<Resource, 'approvalStatus'>
): ResourceApprovalStatus {
  return resource.approvalStatus ?? 'approved'
}

export function isResourceApproved(
  resource: Pick<Resource, 'approvalStatus'>
): boolean {
  return getEffectiveResourceApprovalStatus(resource) === 'approved'
}

/**
 * Checks lab-scoping restrictions for a resource:
 * - If `scopedLabIds` is a non-empty array (mentor-uploaded or lab-scoped resources),
 *   the viewer's lab must be in `scopedLabIds`.
 * - Otherwise preserves legacy single `labId` check when set.
 */
export function matchesResourceLabScope(
  resource: Pick<Resource, 'scopedLabIds' | 'labId'>,
  targetLabId?: string | null
): boolean {
  if (Array.isArray(resource.scopedLabIds) && resource.scopedLabIds.length > 0) {
    if (!targetLabId) return false
    return resource.scopedLabIds.includes(targetLabId)
  }
  if (resource.labId) {
    return !targetLabId || resource.labId === targetLabId
  }
  return true
}

/**
 * Returns the unique Lab Type IDs belonging to the given selected lab IDs
 * from a mentor's assigned labs.
 */
export function getAllowedLabTypeIdsForSelectedLabs(
  mentorLabs: { id: string; labTypeId?: string | null }[],
  selectedLabIds: string[]
): string[] {
  const labById = new Map(mentorLabs.map((l) => [l.id, l]))
  const allowed = new Set<string>()
  for (const labId of selectedLabIds) {
    const lab = labById.get(labId)
    if (lab?.labTypeId) {
      allowed.add(lab.labTypeId)
    }
  }
  return Array.from(allowed)
}

/**
 * Server- and client-side validation for mentor-scoped resource uploads:
 * 1. Mentor must pick 1+ of their OWN assigned labs.
 * 2. "All Lab Types" is Founder-only and forbidden for mentors.
 * 3. Lab Types must be non-empty and a subset of the selected labs' Lab Types.
 */
export function validateMentorResourceTargeting(params: {
  selectedLabIds: string[]
  applyToAllLabTypes?: boolean
  labTypeIds?: string[]
  mentorLabs: { id: string; name: string; labTypeId?: string | null }[]
}): { valid: true } | { valid: false; error: string } {
  const { selectedLabIds, applyToAllLabTypes, labTypeIds, mentorLabs } = params
  const uniqueLabIds = Array.from(new Set(selectedLabIds.filter(Boolean)))
  if (uniqueLabIds.length === 0) {
    return {
      valid: false,
      error: 'Select at least one of your assigned labs.',
    }
  }

  const mentorLabMap = new Map(mentorLabs.map((l) => [l.id, l]))
  for (const labId of uniqueLabIds) {
    if (!mentorLabMap.has(labId)) {
      return {
        valid: false,
        error: 'You can only upload resources for labs assigned to you.',
      }
    }
  }

  if (applyToAllLabTypes === true) {
    return {
      valid: false,
      error: '"All Lab Types" is Founder-only. Select the specific Lab Type(s) of your chosen labs.',
    }
  }

  const allowedTypeIds = new Set(
    getAllowedLabTypeIdsForSelectedLabs(mentorLabs, uniqueLabIds)
  )
  if (allowedTypeIds.size === 0) {
    return {
      valid: false,
      error: 'The selected lab(s) do not have a Lab Type assigned yet. Ask the Founder to assign a Lab Type first.',
    }
  }

  const uniqueTypes = Array.from(new Set((labTypeIds ?? []).filter(Boolean)))
  if (uniqueTypes.length === 0) {
    return {
      valid: false,
      error: 'Select at least one Lab Type matching your chosen labs.',
    }
  }

  for (const typeId of uniqueTypes) {
    if (!allowedTypeIds.has(typeId)) {
      return {
        valid: false,
        error: 'Selected Lab Type must match the Lab Type(s) of the chosen labs.',
      }
    }
  }

  return { valid: true }
}
