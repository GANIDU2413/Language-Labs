import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type {
  Lab,
  ListeningQuestion,
  ReadingQuestion,
  Resource,
  VocabularyQuestion,
} from '../../types'

const require = createRequire(import.meta.url)
const {
  filterReadingQuestions,
  filterVocabularyQuestions,
  formatLabTypeSummary,
  isAllLabTypes,
  isTestTypeReady,
  matchesLabType,
  normalizeLabTypeName,
  partitionLabsByTestType,
  partitionResourcesForStudent,
  scoreListeningQuestions,
  scoreReadingQuestions,
  scoreVocabularyQuestions,
} = require('../labTypes.ts') as typeof import('../labTypes')

describe('Lab Types matching and legacy compatibility', () => {
  it('treats legacy items without type fields as All Lab Types', () => {
    const legacy = {}
    assert.equal(isAllLabTypes(legacy), true)
    assert.equal(matchesLabType(legacy, 'type-a'), true)
    assert.equal(matchesLabType(legacy, 'future-type-z'), true)
    assert.equal(matchesLabType(legacy, null), true)
  })

  it('matches All Lab Types items for current, future, and untyped labs', () => {
    const allTypes = { applyToAllLabTypes: true, labTypeIds: [] }
    assert.equal(isAllLabTypes(allTypes), true)
    assert.equal(matchesLabType(allTypes, 'type-a'), true)
    assert.equal(matchesLabType(allTypes, 'brand-new-future-type'), true)
    assert.equal(matchesLabType(allTypes, undefined), true)
  })

  it('matches specific labTypeIds only for matching types and excludes untyped labs', () => {
    const targeted = { applyToAllLabTypes: false, labTypeIds: ['type-a', 'type-c'] }
    assert.equal(isAllLabTypes(targeted), false)
    assert.equal(matchesLabType(targeted, 'type-a'), true)
    assert.equal(matchesLabType(targeted, 'type-c'), true)
    assert.equal(matchesLabType(targeted, 'type-b'), false)
    assert.equal(matchesLabType(targeted, null), false)
  })
})

describe('Placement test filtering, readiness, and scoring', () => {
  const readingBank: ReadingQuestion[] = [
    {
      id: 'r-legacy',
      paragraph: 'Legacy reading paragraph for everyone.',
      questions: [
        { id: 'rq-1', question: 'Q1?', options: ['A', 'B', 'C', 'D'], correctIndex: 0 },
      ],
    },
    {
      id: 'r-a',
      paragraph: 'Reading specifically for Type A.',
      applyToAllLabTypes: false,
      labTypeIds: ['type-a'],
      questions: [
        { id: 'rq-2', question: 'Q2?', options: ['A', 'B', 'C', 'D'], correctIndex: 2 },
        { id: 'rq-3', question: 'Q3?', options: ['A', 'B', 'C', 'D'], correctIndex: 1 },
      ],
    },
    {
      id: 'r-b',
      paragraph: 'Reading specifically for Type B.',
      applyToAllLabTypes: false,
      labTypeIds: ['type-b'],
      questions: [
        { id: 'rq-4', question: 'Q4?', options: ['A', 'B', 'C', 'D'], correctIndex: 3 },
      ],
    },
  ]

  const vocabBank: VocabularyQuestion[] = [
    {
      id: 'v-a',
      sentence: 'Type A ___ sentence.',
      correctAnswer: 'alpha',
      options: ['alpha', 'beta', 'gamma', 'delta'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-a'],
    },
    {
      id: 'v-a-2',
      sentence: 'Second Type A ___ sentence.',
      correctAnswer: 'one',
      options: ['one', 'two', 'three', 'four'],
      applyToAllLabTypes: false,
      labTypeIds: ['type-a'],
    },
  ]

  it('filters Reading and Vocabulary by English Test Type plus All Lab Types', () => {
    const readingA = filterReadingQuestions(readingBank, 'type-a')
    assert.deepEqual(
      readingA.map((r) => r.id),
      ['r-legacy', 'r-a']
    )

    const readingB = filterReadingQuestions(readingBank, 'type-b')
    assert.deepEqual(
      readingB.map((r) => r.id),
      ['r-legacy', 'r-b']
    )

    const vocabA = filterVocabularyQuestions(vocabBank, 'type-a')
    assert.equal(vocabA.length, 2)
    const vocabB = filterVocabularyQuestions(vocabBank, 'type-b')
    assert.equal(vocabB.length, 0)
  })

  it('blocks starting a test if a type lacks Reading or Vocabulary questions', () => {
    assert.equal(isTestTypeReady(readingBank, vocabBank, 'type-a'), true)
    assert.equal(isTestTypeReady(readingBank, vocabBank, 'type-b'), false)
    assert.equal(isTestTypeReady(readingBank, vocabBank, ''), false)
  })

  it('scores Reading, Vocabulary, and Listening accurately when question counts differ by type', () => {
    const readingA = filterReadingQuestions(readingBank, 'type-a') // 3 sub-questions (rq-1, rq-2, rq-3)
    const readingB = filterReadingQuestions(readingBank, 'type-b') // 2 sub-questions (rq-1, rq-4)

    // 2 of 3 correct for Type A -> 67%
    assert.equal(
      scoreReadingQuestions(readingA, [
        { questionId: 'rq-1', selectedAnswer: 0 },
        { questionId: 'rq-2', selectedAnswer: 2 },
        { questionId: 'rq-3', selectedAnswer: 0 },
      ]),
      67
    )

    // 1 of 2 correct for Type B -> 50%
    assert.equal(
      scoreReadingQuestions(readingB, [
        { questionId: 'rq-1', selectedAnswer: 0 },
        { questionId: 'rq-4', selectedAnswer: 1 },
      ]),
      50
    )

    const vocabA = filterVocabularyQuestions(vocabBank, 'type-a')
    assert.equal(
      scoreVocabularyQuestions(vocabA, [
        { questionId: 'v-a', selectedAnswer: 'alpha' },
        { questionId: 'v-a-2', selectedAnswer: 'wrong' },
      ]),
      50
    )

    const listening: ListeningQuestion[] = [
      {
        id: 'l-1',
        imageUrl: 'img',
        audioUrl: 'aud',
        question: 'L1?',
        options: ['A', 'B', 'C', 'D'],
        correctIndex: 1,
      },
    ]
    assert.equal(
      scoreListeningQuestions(listening, [
        { questionId: 'l-1', selectedAnswer: 1 },
      ]),
      100
    )
  })
})

describe('Student resources & booked lab vs test type separation', () => {
  const resources = [
    { id: 'res-free', title: 'Free', type: 'pdf', isFree: true },
    { id: 'res-legacy', title: 'Legacy', type: 'pdf', isFree: false, unlockWeek: 1 },
    {
      id: 'res-all',
      title: 'All Types',
      type: 'text',
      isFree: false,
      unlockWeek: 1,
      applyToAllLabTypes: true,
      labTypeIds: [],
    },
    {
      id: 'res-type-a',
      title: 'Only A',
      type: 'pdf',
      isFree: false,
      unlockWeek: 1,
      applyToAllLabTypes: false,
      labTypeIds: ['type-a'],
    },
    {
      id: 'res-type-b',
      title: 'Only B',
      type: 'youtube',
      isFree: false,
      unlockWeek: 2,
      applyToAllLabTypes: false,
      labTypeIds: ['type-b'],
    },
  ] as unknown as Resource[]

  it('uses booked lab type (not test type) for lab resources', () => {
    // Student took Type A test, booked Type B lab -> receives Type B + All + Legacy
    const { labResources, freeResources } = partitionResourcesForStudent(
      resources,
      'lab-b',
      'type-b'
    )
    assert.deepEqual(
      labResources.map((r) => r.id),
      ['res-legacy', 'res-all', 'res-type-b']
    )
    assert.deepEqual(
      freeResources.map((r) => r.id),
      ['res-free']
    )
  })

  it('shows only All Lab Types (and legacy) resources when booked lab has no type', () => {
    const { labResources } = partitionResourcesForStudent(
      resources,
      'lab-unassigned',
      null
    )
    assert.deepEqual(
      labResources.map((r) => r.id),
      ['res-legacy', 'res-all']
    )
  })
})

describe('Available labs partitioning & formatting', () => {
  const labs = [
    { id: 'l1', name: 'Lab 1', labTypeId: 'type-a' },
    { id: 'l2', name: 'Lab 2', labTypeId: 'type-b' },
    { id: 'l3', name: 'Lab 3' }, // unassigned
  ] as unknown as Lab[]

  it('puts matching English Test Type labs under Recommended and others under Other Labs', () => {
    const { recommended, other } = partitionLabsByTestType(labs, 'type-a')
    assert.deepEqual(
      recommended.map((l) => l.id),
      ['l1']
    )
    assert.deepEqual(
      other.map((l) => l.id),
      ['l2', 'l3']
    )
  })

  it('normalizes Lab Type names and formats summaries', () => {
    assert.equal(normalizeLabTypeName('  IELTS Prep  '), 'ielts prep')
    assert.equal(
      formatLabTypeSummary({ applyToAllLabTypes: true }, { a: 'Alpha' }),
      'All Lab Types'
    )
    assert.equal(
      formatLabTypeSummary(
        { applyToAllLabTypes: false, labTypeIds: ['a', 'b'] },
        { a: 'Alpha', b: 'Beta' }
      ),
      'Alpha, Beta'
    )
  })
})
