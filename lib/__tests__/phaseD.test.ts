import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { Lab, Resource } from '@/types'

const require = createRequire(import.meta.url)
const {
  getEffectiveResourceApprovalStatus,
  isResourceApproved,
  matchesResourceLabScope,
  getAllowedLabTypeIdsForSelectedLabs,
  validateMentorResourceTargeting,
} = require('../resources.ts') as typeof import('../resources')

const {
  partitionResourcesForStudent,
} = require('../labTypes.ts') as typeof import('../labTypes')

describe('Phase D: Resource approval & lab-scope helpers', () => {
  it('treats legacy resources without approvalStatus as approved and blocks pending/rejected', () => {
    assert.equal(getEffectiveResourceApprovalStatus({}), 'approved')
    assert.equal(isResourceApproved({}), true)
    assert.equal(isResourceApproved({ approvalStatus: 'approved' }), true)
    assert.equal(isResourceApproved({ approvalStatus: 'pending' }), false)
    assert.equal(isResourceApproved({ approvalStatus: 'rejected' }), false)
  })

  it('scopes resources strictly when scopedLabIds is non-empty', () => {
    assert.equal(
      matchesResourceLabScope({ scopedLabIds: ['lab-1', 'lab-3'] }, 'lab-1'),
      true
    )
    assert.equal(
      matchesResourceLabScope({ scopedLabIds: ['lab-1', 'lab-3'] }, 'lab-2'),
      false
    )
    assert.equal(
      matchesResourceLabScope({ scopedLabIds: ['lab-1'] }, null),
      false
    )
    assert.equal(matchesResourceLabScope({}, 'lab-2'), true)
  })
})

describe('Phase D: Mentor resource targeting validation', () => {
  const mentorLabs: Pick<Lab, 'id' | 'name' | 'labTypeId'>[] = [
    { id: 'lab-a', name: 'IELTS Morning', labTypeId: 'type-ielts' },
    { id: 'lab-b', name: 'Spoken Evening', labTypeId: 'type-spoken' },
    { id: 'lab-untyped', name: 'Unassigned Lab', labTypeId: undefined },
  ]

  it('derives allowed Lab Types solely from selected mentor labs', () => {
    assert.deepEqual(
      getAllowedLabTypeIdsForSelectedLabs(mentorLabs, ['lab-a']),
      ['type-ielts']
    )
    assert.deepEqual(
      getAllowedLabTypeIdsForSelectedLabs(mentorLabs, ['lab-a', 'lab-b']),
      ['type-ielts', 'type-spoken']
    )
    assert.deepEqual(
      getAllowedLabTypeIdsForSelectedLabs(mentorLabs, ['lab-untyped']),
      []
    )
  })

  it('rejects empty lab selection, unowned labs, All Lab Types, and mismatched types', () => {
    // No labs selected
    const noLabs = validateMentorResourceTargeting({
      selectedLabIds: [],
      applyToAllLabTypes: false,
      labTypeIds: ['type-ielts'],
      mentorLabs,
    })
    assert.equal(noLabs.valid, false)

    // Lab owned by another mentor
    const unowned = validateMentorResourceTargeting({
      selectedLabIds: ['lab-other'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-ielts'],
      mentorLabs,
    })
    assert.equal(unowned.valid, false)

    // All Lab Types forbidden for mentors
    const allTypes = validateMentorResourceTargeting({
      selectedLabIds: ['lab-a'],
      applyToAllLabTypes: true,
      labTypeIds: [],
      mentorLabs,
    })
    assert.equal(allTypes.valid, false)

    // Selected lab has no Lab Type
    const untyped = validateMentorResourceTargeting({
      selectedLabIds: ['lab-untyped'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-ielts'],
      mentorLabs,
    })
    assert.equal(untyped.valid, false)

    // Lab Type does not match selected labs
    const mismatchedType = validateMentorResourceTargeting({
      selectedLabIds: ['lab-a'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-spoken'],
      mentorLabs,
    })
    assert.equal(mismatchedType.valid, false)
  })

  it('accepts valid mentor selection across one or more assigned labs and matching types', () => {
    const ok = validateMentorResourceTargeting({
      selectedLabIds: ['lab-a', 'lab-b'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-ielts', 'type-spoken'],
      mentorLabs,
    })
    assert.deepEqual(ok, { valid: true })
  })
})

describe('Phase D: Student resource visibility hides unapproved and wrong-lab uploads', () => {
  const mkResource = (overrides: Partial<Resource>): Resource =>
    ({
      id: 'res-1',
      title: 'Material',
      type: 'pdf',
      isFree: false,
      unlockWeek: 1,
      applyToAllLabTypes: false,
      labTypeIds: ['type-ielts'],
      createdAt: {} as Resource['createdAt'],
      ...overrides,
    }) as Resource

  it('shows only approved resources scoped to the booked lab or unscoped founder resources', () => {
    const resources: Resource[] = [
      mkResource({ id: 'legacy-approved' }),
      mkResource({
        id: 'mentor-pending',
        scopedLabIds: ['lab-a'],
        approvalStatus: 'pending',
      }),
      mkResource({
        id: 'mentor-rejected',
        scopedLabIds: ['lab-a'],
        approvalStatus: 'rejected',
      }),
      mkResource({
        id: 'mentor-approved-lab-a',
        scopedLabIds: ['lab-a'],
        approvalStatus: 'approved',
      }),
      mkResource({
        id: 'mentor-approved-lab-b-same-type',
        scopedLabIds: ['lab-b'],
        approvalStatus: 'approved',
      }),
      mkResource({
        id: 'free-approved',
        isFree: true,
        approvalStatus: 'approved',
      }),
      mkResource({
        id: 'free-pending',
        isFree: true,
        approvalStatus: 'pending',
      }),
    ]

    const { labResources, freeResources } = partitionResourcesForStudent(
      resources,
      'lab-a',
      'type-ielts'
    )

    assert.deepEqual(
      labResources.map((r) => r.id),
      ['legacy-approved', 'mentor-approved-lab-a']
    )
    assert.deepEqual(
      freeResources.map((r) => r.id),
      ['free-approved']
    )
  })
})
