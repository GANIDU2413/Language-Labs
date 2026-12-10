import type {
  Lab,
  ListeningQuestion,
  ReadingQuestion,
  Resource,
  TestAnswer,
  VocabularyQuestion,
} from '@/types'

export interface LabTypeTargeted {
  applyToAllLabTypes?: boolean
  labTypeIds?: string[]
}

/**
 * Returns true if an item applies to "All Lab Types" (including future types).
 * Legacy items where neither `applyToAllLabTypes` nor `labTypeIds` is set
 * are also treated as "All Lab Types".
 */
export function isAllLabTypes(item: LabTypeTargeted): boolean {
  if (item.applyToAllLabTypes === true) return true
  if (item.applyToAllLabTypes === false) return false
  if (Array.isArray(item.labTypeIds) && item.labTypeIds.length > 0) return false
  return true
}

/**
 * Checks whether a targeted resource or question matches a given Lab Type ID.
 * If `targetLabTypeId` is missing (e.g. a booked lab with no assigned type),
 * only "All Lab Types" items match.
 */
export function matchesLabType(
  item: LabTypeTargeted,
  targetLabTypeId?: string | null
): boolean {
  if (isAllLabTypes(item)) return true
  if (!targetLabTypeId) return false
  return Array.isArray(item.labTypeIds) && item.labTypeIds.includes(targetLabTypeId)
}

/**
 * Normalizes a Lab Type name for case-insensitive uniqueness checks.
 */
export function normalizeLabTypeName(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * Formats a human-readable label for a targeted item's Lab Types.
 */
export function formatLabTypeSummary(
  item: LabTypeTargeted,
  typeNamesById: Record<string, string>
): string {
  if (isAllLabTypes(item)) return 'All Lab Types'
  const names = (item.labTypeIds ?? [])
    .map((id) => typeNamesById[id])
    .filter(Boolean)
  return names.length > 0 ? names.join(', ') : 'Assigned Lab Type (removed)'
}

/**
 * Filters Reading questions for a student's chosen English Test Type.
 */
export function filterReadingQuestions(
  questions: ReadingQuestion[],
  englishTestTypeId: string
): ReadingQuestion[] {
  if (!englishTestTypeId) return []
  return questions.filter(
    (q) =>
      matchesLabType(q, englishTestTypeId) &&
      Array.isArray(q.questions) &&
      q.questions.length > 0
  )
}

/**
 * Filters Vocabulary questions for a student's chosen English Test Type.
 */
export function filterVocabularyQuestions(
  questions: VocabularyQuestion[],
  englishTestTypeId: string
): VocabularyQuestion[] {
  if (!englishTestTypeId) return []
  return questions.filter((q) => matchesLabType(q, englishTestTypeId))
}

/**
 * Checks whether a test type has at least 1 Reading question and 1 Vocabulary question,
 * preventing students from starting a broken or empty test.
 */
export function isTestTypeReady(
  reading: ReadingQuestion[],
  vocabulary: VocabularyQuestion[],
  englishTestTypeId: string
): boolean {
  if (!englishTestTypeId) return false
  const filteredReading = filterReadingQuestions(reading, englishTestTypeId)
  const filteredVocabulary = filterVocabularyQuestions(
    vocabulary,
    englishTestTypeId
  )
  return filteredReading.length > 0 && filteredVocabulary.length > 0
}

/**
 * Partitions non-free lab resources vs free resources for a student's booked lab.
 * - Free resources are visible to everyone.
 * - Lab-session resources must match the booked lab's `labTypeId` or "All Lab Types".
 * - If the booked lab has no `labTypeId`, only "All Lab Types" resources match.
 * - Legacy `r.labId` (if explicitly set on a resource) is still respected.
 */
export function partitionResourcesForStudent(
  resources: Resource[],
  bookedLabId?: string | null,
  bookedLabTypeId?: string | null
): { labResources: Resource[]; freeResources: Resource[] } {
  const approved = resources.filter(
    (r) => !r.approvalStatus || r.approvalStatus === 'approved'
  )
  const freeResources = approved.filter((r) => r.isFree)
  const labResources = approved.filter((r) => {
    if (r.isFree) return false
    if (Array.isArray(r.scopedLabIds) && r.scopedLabIds.length > 0) {
      if (!bookedLabId || !r.scopedLabIds.includes(bookedLabId)) return false
    } else if (r.labId && bookedLabId && r.labId !== bookedLabId) {
      return false
    }
    return matchesLabType(r, bookedLabTypeId)
  })
  return { labResources, freeResources }
}

/**
 * Partitions available labs into "Recommended Labs" (matching English Test Type)
 * and "Other Labs" (remaining labs, including unassigned ones).
 */
export function partitionLabsByTestType(
  labs: Lab[],
  englishTestTypeId?: string | null
): { recommended: Lab[]; other: Lab[] } {
  if (!englishTestTypeId) {
    return { recommended: [], other: labs }
  }
  const recommended: Lab[] = []
  const other: Lab[] = []
  for (const lab of labs) {
    if (lab.labTypeId === englishTestTypeId) {
      recommended.push(lab)
    } else {
      other.push(lab)
    }
  }
  return { recommended, other }
}

/**
 * Score Reading section as a percentage (0-100) using only the filtered questions.
 */
export function scoreReadingQuestions(
  questions: ReadingQuestion[],
  answers: TestAnswer[]
): number {
  const flat = questions.flatMap((passage) => passage.questions)
  if (flat.length === 0) return 0
  const answerMap = new Map(answers.map((a) => [a.questionId, a.selectedAnswer]))
  const correct = flat.filter(
    (q) => answerMap.get(q.id) === q.correctIndex
  ).length
  return Math.round((correct / flat.length) * 100)
}

/**
 * Score Vocabulary section as a percentage (0-100) using only the filtered questions.
 */
export function scoreVocabularyQuestions(
  questions: VocabularyQuestion[],
  answers: TestAnswer[]
): number {
  if (questions.length === 0) return 0
  const answerMap = new Map(answers.map((a) => [a.questionId, a.selectedAnswer]))
  const correct = questions.filter(
    (q) => answerMap.get(q.id) === q.correctAnswer
  ).length
  return Math.round((correct / questions.length) * 100)
}

/**
 * Score Listening section as a percentage (0-100).
 */
export function scoreListeningQuestions(
  questions: ListeningQuestion[],
  answers: TestAnswer[]
): number {
  if (questions.length === 0) return 0
  const answerMap = new Map(answers.map((a) => [a.questionId, a.selectedAnswer]))
  const correct = questions.filter(
    (q) => answerMap.get(q.id) === q.correctIndex
  ).length
  return Math.round((correct / questions.length) * 100)
}
