import { Timestamp } from 'firebase/firestore';

// ---------------------------------------------------------------------------
// Shared enums / unions
// ---------------------------------------------------------------------------

export type UserRole = 'student' | 'mentor' | 'admin';

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** 'pending' until OTP verified; 'active' after; 'enrolled' once payment is confirmed */
export type AccountStatus = 'pending' | 'active' | 'enrolled';

export type EnglishLevel =
  | 'Beginner'
  | 'Elementary'
  | 'Intermediate'
  | 'Upper-Intermediate'
  | 'Advanced';

/** Blue = available, Grey = booked (payment pending), Red = confirmed (paid) */
export type SeatStatus = 'available' | 'pending' | 'confirmed';

export type PaymentStatus = 'pending' | 'confirmed' | 'rejected';

export type LabStatus = 'notStarted' | 'ongoing' | 'completed';

export type LevelTestSection = 'reading' | 'vocabulary' | 'listening' | 'speaking';

export type InClassTestSection = 'reading' | 'vocabulary';

export type ResourceType = 'pdf' | 'youtube' | 'text';

// ---------------------------------------------------------------------------
// users — student accounts (single admin account also lives here)
// ---------------------------------------------------------------------------

export interface User {
  uid: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  level?: EnglishLevel;
  /** Set once the student books a seat in a lab */
  enrolledLabId?: string;
  /** Dashboard unlocks only after admin confirms payment */
  dashboardUnlocked: boolean;
  /** Used to hard-delete non-enrolled students 7 days after their test */
  testTakenAt?: Timestamp;
  /** Selected English Test Type before starting the placement test (locked on start) */
  englishTestTypeId?: string;
  /** Timestamp when the student started the placement test (locks englishTestTypeId) */
  testStartedAt?: Timestamp;
  /** True once the completion certificate email has been sent */
  certificateEmailSent?: boolean;
  /** When true, student's access to the platform is temporarily blocked */
  disabled?: boolean;
  disabledAt?: Timestamp;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// admins — public mentor profile shown on the homepage (doc id: 'profile')
// ---------------------------------------------------------------------------

/** Bank transfer details shown on the payment page (doc: admins/bank) */
export interface BankDetails {
  accountName: string;
  accountNumber: string;
  bankName: string;
  branch: string;
  instructions?: string;
}

/** About Us page content managed by admin (doc: admins/about) */
export interface AboutContent {
  heroTitle: string;
  heroSubtitle: string;
  missionTitle: string;
  missionDescription: string;
  storyTitle: string;
  storyDescription: string;
}

/** Contact Us page content managed by admin (doc: admins/contact) */
export interface ContactContent {
  heading: string;
  subheading: string;
  email: string;
  phone: string;
  whatsappNumber: string;
  address: string;
  operatingHours: string;
}


export interface MentorProfile {
  firstName: string;
  lastName: string;
  /** Firebase Storage download URL of the profile photo */
  photoUrl?: string;
  introduction: string;
  qualifications: string[];
  teachingStyle: string;
  whyCreated: string;
  /** WhatsApp number for Founder acting as mentor */
  whatsappNumber?: string;
  /** Experience summary for Founder acting as mentor */
  experience?: string;
}

// ---------------------------------------------------------------------------
// mentors — mentor accounts created by the Founder (doc id: uid)
// ---------------------------------------------------------------------------

export interface Mentor {
  id: string;
  uid: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  experience: string;
  photoUrl?: string;
  active: boolean;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
}

/** Unified mentor representation returned by the Mentor Directory for both mentors and Founder */
export interface UnifiedMentor {
  uid: string;
  role: 'admin' | 'mentor';
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  whatsappNumber?: string;
  experience?: string;
  photoUrl?: string;
  active: boolean;
  isFounder: boolean;
}

// ---------------------------------------------------------------------------
// labs — lab batches, exactly 6 seats each
// ---------------------------------------------------------------------------

export interface Seat {
  /** 1–6 */
  seatNumber: number;
  status: SeatStatus;
  /** Student occupying the seat, if any */
  studentId?: string;
  bookingId?: string;
}

export interface LabType {
  id: string;
  name: string;
  description?: string;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
}

export interface Lab {
  id: string;
  name: string;
  /** Assigned Lab Type document ID; optional for legacy labs until admin assigns one */
  labTypeId?: string;
  description?: string;
  startDate: Timestamp;
  /** Assigned mentor UID (mentor or Founder/admin); optional for legacy labs */
  mentorId?: string;
  /** e.g. "Tuesdays and Thursdays, 6:00 PM — 7:30 PM" */
  schedule: string;
  /** Structured weekdays (0=Sun..6=Sat) in Asia/Colombo */
  scheduleDays?: Weekday[];
  /** Structured start time in 24h HH:mm (Asia/Colombo) */
  scheduleStartTime?: string;
  /** Structured end time in 24h HH:mm (Asia/Colombo) */
  scheduleEndTime?: string;
  /** Lab timezone (defaults to Asia/Colombo) */
  scheduleTimezone?: 'Asia/Colombo';
  /** Display text, e.g. "8 Weeks — Twice a Week — 16 Sessions" */
  duration?: string;
  /** Total sessions in the lab (Day 1–16) */
  totalSessions: number;
  /** Current unlocked week, set by admin (controls resource unlocking) */
  currentWeek: number;
  /** Highest week the admin has marked complete (0–8) */
  weekCompleted?: number;
  /** Course modules the admin has marked complete (names from COURSE_MODULES) */
  modulesCompleted?: string[];
  seats: Seat[];
  status: LabStatus;
  /** Lab fee shown on the payment page */
  fee?: number;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// bookings — seat bookings + payment status
// ---------------------------------------------------------------------------

export interface Booking {
  id: string;
  labId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  /** 1–6 */
  seatNumber: number;
  /** Admin confirms bank transfer manually (Yes/No toggle) */
  paymentStatus: PaymentStatus;
  paymentConfirmedAt?: Timestamp;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// waitingList — max 12 students, admin-only visibility
// ---------------------------------------------------------------------------

export interface WaitingListEntry {
  id: string;
  /** Set when the visitor was a logged-in student; public visitors have none */
  studentId?: string;
  fullName: string;
  email: string;
  phone: string;
  /** Set true once the "new lab created" email has been sent */
  notified: boolean;
  joinedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// testQuestions — level test content (4 sections)
// ---------------------------------------------------------------------------

/** A single multiple-choice question with 4 options */
export interface MCQuestion {
  id: string;
  question: string;
  options: string[]; // always 4
  correctIndex: number; // 0–3
}

/** Reading: paragraph + 2–3 questions */
export interface ReadingQuestion {
  id: string;
  paragraph: string;
  questions: MCQuestion[];
  /** When true (or when both applyToAllLabTypes & labTypeIds are unset), applies to all types */
  applyToAllLabTypes?: boolean;
  labTypeIds?: string[];
}

/** Vocabulary: sentence with a blank + 4 word options */
export interface VocabularyQuestion {
  id: string;
  /** Complete sentence containing ___ where the blank is */
  sentence: string;
  /** The correct word */
  correctAnswer: string;
  /** 4 words; as stored by the admin the first one is correct — shuffle before display */
  options: string[];
  /** When true (or when both applyToAllLabTypes & labTypeIds are unset), applies to all types */
  applyToAllLabTypes?: boolean;
  labTypeIds?: string[];
}

/** Listening: image + audio clip + 4 options */
export interface ListeningQuestion {
  id: string;
  imageUrl: string;
  audioUrl: string;
  question: string;
  options: string[]; // always 4
  correctIndex: number; // 0–3
}

/** Speaking: 1 question, answered via browser recording */
export interface SpeakingQuestion {
  id: string;
  question: string;
}

/** One collected answer during a test — no correctness info attached */
export interface TestAnswer {
  questionId: string;
  /**
   * What the student picked: an option index (0–3) for reading/listening,
   * or the chosen word for vocabulary (options are shuffled on display,
   * so an index would be meaningless there).
   */
  selectedAnswer: number | string;
}

/** Full level test content document */
export interface TestQuestions {
  id: string;
  reading: ReadingQuestion[];
  vocabulary: VocabularyQuestion[];
  listening: ListeningQuestion[];
  speaking: SpeakingQuestion;
  updatedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// testResults — student test scores + speaking file url
// ---------------------------------------------------------------------------

export interface TestResult {
  id: string;
  studentId: string;
  /** English Test Type chosen by the student for this test */
  englishTestTypeId?: string;
  /** Section scores as percentages (0–100) */
  readingScore: number;
  vocabularyScore: number;
  listeningScore: number;
  /** Marked manually by admin after listening to the recording */
  speakingScore: number | null;
  /** Recording URL — deleted from Storage after admin marks and emails; null when mic was skipped */
  speakingFileUrl: string | null;
  reviewedByAdmin: boolean;
  reviewedAt?: Timestamp;
  /** Assigned once the admin reviews the speaking recording */
  level?: EnglishLevel;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// resources — free or week-locked learning materials
// ---------------------------------------------------------------------------

export type ResourceApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface Resource {
  id: string;
  title: string;
  description?: string;
  type: ResourceType;
  /** Firebase Storage download URL — for type 'pdf' */
  fileUrl?: string;
  /** YouTube video URL — for type 'youtube' */
  youtubeUrl?: string;
  /** Optional custom thumbnail — falls back to the YouTube-derived one */
  thumbnailUrl?: string;
  /** Optional mini thumbnail image path, e.g. /images/mini-images/mini-c-1.png */
  thumbnailImage?: string;
  /** Inline post content — for type 'text' */
  content?: string;
  /** Free resources show on the public site; others unlock by week */
  isFree: boolean;
  /** Required when not free — week number that unlocks it */
  unlockWeek?: number;
  /** Required when not free — applies to all lab types (including future ones) */
  applyToAllLabTypes?: boolean;
  /** Required when not free and applyToAllLabTypes is false — matching LabType IDs */
  labTypeIds?: string[];
  /** When non-empty, resource is restricted strictly to students/mentors in these lab IDs */
  scopedLabIds?: string[];
  /** Approval workflow for mentor uploads ('pending' | 'approved' | 'rejected'); legacy/admin defaults to 'approved' */
  approvalStatus?: ResourceApprovalStatus;
  /** Required reason when Founder rejects a mentor upload */
  rejectionReason?: string;
  /** UID of the admin/mentor who uploaded the resource */
  uploadedBy?: string;
  /** Display name of the uploader */
  uploadedByName?: string;
  uploadedByRole?: 'admin' | 'mentor';
  /** Admin UID who approved or rejected */
  reviewedBy?: string;
  reviewedAt?: Timestamp;
  /** Legacy optional field */
  labId?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// certificates — issued completion certificate snapshots
// ---------------------------------------------------------------------------

export interface Certificate {
  id: string;
  studentId: string;
  labId: string;
  labName: string;
  /** Snapshot of the booked lab's type name when issued; omitted if lab had no type */
  labTypeName?: string;
  issuedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// mentorContactLogs — 24h rate limit per student per mentor
// ---------------------------------------------------------------------------

export interface MentorContactLog {
  id: string;
  studentId: string;
  mentorId: string;
  labId: string;
  lastSentAt: Timestamp;
}

// ---------------------------------------------------------------------------
// mentorAttendance — mentor session check-ins / check-outs
// ---------------------------------------------------------------------------

export type MentorAttendanceRecordStatus = 'on_time' | 'late' | 'absent';

export type MentorSessionEffectiveStatus =
  | 'upcoming'
  | 'open'
  | 'on_time'
  | 'late'
  | 'absent'
  | 'on_leave'
  | 'substituted'
  | 'not_held';

export interface MentorAttendanceRecord {
  id: string;
  labId: string;
  labName: string;
  mentorId: string;
  sessionNumber: number;
  weekNumber: number;
  /** YYYY-MM-DD in Asia/Colombo */
  sessionDate: string;
  scheduledStartAt: Timestamp;
  scheduledEndAt: Timestamp;
  checkInAt?: Timestamp;
  checkOutAt?: Timestamp;
  status: MentorAttendanceRecordStatus;
  lateMinutes?: number;
  isSubstitute?: boolean;
  /** Optional manual correction metadata (Phase E) */
  correctedByAdmin?: boolean;
  correctionReason?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// sessionZoomLinks — Zoom links per lab session date
// ---------------------------------------------------------------------------

export interface SessionZoomLink {
  id: string;
  labId: string;
  sessionNumber?: number;
  /** YYYY-MM-DD in Asia/Colombo */
  sessionDate: string;
  zoomUrl: string;
  note?: string;
  updatedBy: string;
  updatedByName: string;
  version: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// leaveSessionOverrides — per-session substitute / not-held overrides (Phase E)
// ---------------------------------------------------------------------------

export interface LeaveSessionOverride {
  id: string;
  leaveRequestId: string;
  labId: string;
  sessionDate: string;
  sessionNumber?: number;
  originalMentorId: string;
  resolution: 'substituted' | 'not_held';
  substituteMentorId?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// leaveRequests — HRM leave requests from mentors and Founder (Phase E)
// ---------------------------------------------------------------------------

export type LeaveType = 'sick' | 'casual' | 'personal' | 'emergency' | 'other';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveAffectedSessionSummary {
  labId: string;
  labName: string;
  sessionNumber: number;
  sessionDate: string;
  startTimeLabel: string;
  resolution?: 'substituted' | 'not_held';
  substituteMentorId?: string;
  substituteMentorName?: string;
}

export interface LeaveRequest {
  id: string;
  mentorId: string;
  mentorName: string;
  isFounderLeave?: boolean;
  startDate: string;
  endDate: string;
  leaveType: LeaveType;
  reason: string;
  status: LeaveStatus;
  affectedSessions: LeaveAffectedSessionSummary[];
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: Timestamp;
  cancelledAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// mentorAttendanceAudits — manual correction audit trail (Phase E)
// ---------------------------------------------------------------------------

export interface MentorAttendanceAuditSnapshot {
  status: MentorSessionEffectiveStatus;
  lateMinutes: number;
  checkInAtMillis: number | null;
  checkOutAtMillis: number | null;
}

export interface MentorAttendanceAudit {
  id: string;
  attendanceDocId: string;
  labId: string;
  labName: string;
  sessionDate: string;
  sessionNumber: number;
  mentorId: string;
  mentorName: string;
  previousValue: MentorAttendanceAuditSnapshot;
  newValue: MentorAttendanceAuditSnapshot;
  reason: string;
  changedBy: string;
  changedByName: string;
  changedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// mentorFeedback — student feedback per lab mentor (Phase F)
// ---------------------------------------------------------------------------

export interface MentorFeedback {
  /** Deterministic ID: `${labId}_${studentId}_${mentorId}` */
  id: string;
  labId: string;
  labName: string;
  studentId: string;
  studentName: string;
  mentorId: string;
  mentorName: string;
  /** 1–5 integer */
  rating: number;
  comment: string;
  hiddenByAdmin?: boolean;
  hiddenReason?: string;
  hiddenBy?: string;
  hiddenAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ---------------------------------------------------------------------------
// inClassTests — admin-created quizzes (Reading + Vocabulary only)
// ---------------------------------------------------------------------------

export interface InClassTest {
  id: string;
  labId: string;
  title: string;
  reading: ReadingQuestion[];
  vocabulary: VocabularyQuestion[];
  /** Students may attend only within [startTime, startTime + durationMinutes] */
  startTime: Timestamp;
  durationMinutes: number;
  /** Stored as 'scheduled'; Active/Completed are derived from startTime + duration */
  status: 'scheduled';
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// inClassResults — in-class quiz scores (marks only, no answer data)
// ---------------------------------------------------------------------------

export interface InClassResult {
  id: string;
  testId: string;
  labId: string;
  studentId: string;
  /** Set when the student opens the test (drives the In Progress status) */
  startedAt?: Timestamp;
  /** Correct answers per section (counts, not percentages) */
  readingScore?: number;
  vocabularyScore?: number;
  /** Total correct answers */
  score?: number;
  totalQuestions?: number;
  /** Percentage 0–100 */
  totalScore?: number;
  submittedAt?: Timestamp;
}

// ---------------------------------------------------------------------------
// attendance — session attendance per student
// ---------------------------------------------------------------------------

export interface AttendanceRecord {
  id: string;
  labId: string;
  studentId: string;
  /** Session number, Day 1–16 */
  sessionNumber: number;
  /** Week 1–8 (two sessions per week) */
  weekNumber: number;
  present: boolean;
  date: Timestamp;
}

// ---------------------------------------------------------------------------
// otpCodes — email OTP verification codes
// ---------------------------------------------------------------------------

export interface OtpCode {
  /** Document id is the email address */
  id: string;
  email: string;
  code: string;
  expiresAt: Timestamp;
  used: boolean;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// suggestions — anonymous visitor/student suggestions
// ---------------------------------------------------------------------------

export interface Suggestion {
  id: string;
  suggestion: string;
  category?: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// books — Bookstore catalog & PDF reader metadata
// ---------------------------------------------------------------------------

export interface Book {
  id: string;
  title: string;
  description: string;
  coverUrl: string;
  coverPath: string;
  pdfUrl: string;
  pdfPath: string;
  published: boolean;
  displayOrder: number;
  uploadedBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Public-safe book projection (never exposes raw Storage paths or PDF URL) */
export interface PublicBook {
  id: string;
  title: string;
  description: string;
  coverUrl: string;
  displayOrder: number;
  createdAtMillis: number;
}

