import type { SetId } from "./assessment";
import type { ClassificationStatus, DashboardStatus, EvaluationAttemptView, FinalReport, Quadrant } from "./competency";
import type { AdminProctoring, ProctoringCounts } from "./proctoring";
import type { Stage2Responses } from "./assessment";

// ------------------------------------------------------------------ Administrators and roles
export const adminRoles = ["super_admin", "admin", "evaluator"] as const;
export type AdminRole = (typeof adminRoles)[number];
export const adminRoleLabels: Record<AdminRole, string> = {
  super_admin: "Super Admin",
  admin: "Administrator",
  evaluator: "Evaluator",
};
export type AdminPermission =
  | "view" | "codes" | "evaluate" | "retries" | "proctoring" | "export" | "testing" | "delete" | "manage_admins" | "questions";
/** What each role may do. Permanent deletion and administrator management are reserved for Super Admins. */
export const adminPermissions: Record<AdminRole, readonly AdminPermission[]> = {
  super_admin: ["view", "codes", "evaluate", "retries", "proctoring", "export", "testing", "delete", "manage_admins", "questions"],
  admin: ["view", "codes", "evaluate", "retries", "proctoring", "export", "testing", "questions"],
  evaluator: ["view", "evaluate"],
};
export interface AdminSessionView {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  mustChangePassword: boolean;
  permissions: AdminPermission[];
}
export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  disabled: boolean;
  mustChangePassword: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

// ------------------------------------------------------------------ Candidates
export type StageState = "not_started" | "in_progress" | "submitted" | "evaluated" | "retry_approved";
export type CandidateStatus = "completed" | "pending_evaluation" | "incomplete" | "retry_requested" | "registered";
/** The professional class(es) with the highest category score: the candidate's classification. Ties list every class. */
export function bestClasses(categories: { name: string; score: { display: string } | null }[]): { names: string[]; score: string } | null {
  const scored = categories.filter(c => c.score);
  if (!scored.length) return null;
  const top = Math.max(...scored.map(c => Number(c.score!.display)));
  const names = scored.filter(c => Number(c.score!.display) === top).map(c => c.name);
  return { names, score: scored.find(c => c.name === names[0])!.score!.display };
}
export interface CandidateRow {
  testStudent?: boolean;
  studentId: string;
  /** Short display ID (BS-XXXXXXXX), also typed to confirm deletions. */
  displayId: string;
  fullName: string;
  email: string | null;
  city: string | null;
  registeredAt: number | null;
  prototype: boolean;
  stages: { stage1: boolean; stage2: StageState; stage3: StageState; stage4: StageState };
  status: CandidateStatus;
  reportStatus: DashboardStatus;
  combined: string | null;
  /** Best-matching professional class(es), e.g. "Go-Getter". */
  topClass: string | null;
  quadrant: Quadrant | null;
  classification: ClassificationStatus | null;
  boundary: boolean;
  tabSwitches: number;
  fullscreenExits: number;
  retryPending: boolean;
}
export interface CandidateQuery {
  includeTests?: boolean;
  q?: string;
  status?: "all" | CandidateStatus;
  classification?: "all" | "PLUS_PLUS" | "PLUS_MINUS" | "MINUS_PLUS" | "MINUS_MINUS" | "INSUFFICIENT" | "BOUNDARY";
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
  /** Order by final score; without it the list stays newest registration first. */
  sort?: "score_asc" | "score_desc";
}
export interface CandidatePage {
  rows: CandidateRow[];
  total: number;
  page: number;
  pageSize: number;
}
export interface PortalDashboard {
  testCount: number;
  configVersion: string;
  metrics: { registered: number; classified: number; pendingStage3: number; pendingRetries: number };
  quadrants: Record<"PLUS_PLUS" | "PLUS_MINUS" | "MINUS_PLUS" | "MINUS_MINUS", number>;
  queues: { insufficient: number; awaitingEvaluation: number; incomplete: number; boundary: number };
  progress: { stage1: number; stage2: number; stage3: number; stage4: number; total: number };
  recent: CandidateRow[];
}
export interface Stage4ResponseRow {
  section: string;
  questionId: string;
  text: string;
  answer: string | null;
}
export interface RetryRequestView {
  id: string;
  studentId: string;
  displayId: string;
  fullName: string;
  stage: 2 | 3 | 4;
  reason: string;
  approximateTime: string;
  details: string;
  status: "pending" | "approved" | "rejected" | "used";
  requestedAt: number;
  previousAttempt: { attemptId: string; status: string; startedAt: number | null; submittedAt: number | null } | null;
  monitoring: ProctoringCounts | null;
  decidedAt?: number;
  decidedBy?: string;
  decisionNote?: string;
  usedAt?: number;
}
export interface AuditEntry {
  id: string;
  at: number;
  adminEmail: string;
  adminName: string;
  action: string;
  target: string | null;
  outcome: "success" | "failure";
  details: string | null;
}
/** Personality Development Course tracking (Overall personality below 7.00). */
export const courseStatuses = ["not_started", "enrolled", "completed"] as const;
export type CourseStatus = (typeof courseStatuses)[number];
export interface CourseStudent {
  studentId: string;
  displayId: string;
  fullName: string;
  email: string | null;
  overallPersonality: string | null;
  focusAreas: string[];
  reportedAt: number;
  status: CourseStatus;
  note?: string;
  updatedAt?: number;
  updatedBy?: string;
  emailed: boolean;
}
/** Whether the student's results email went out. */
export interface ResultEmailStatus {
  status: "not_ready" | "sending" | "sent" | "failed" | "no_email" | "not_configured";
  to?: string;
  sentAt?: number;
  error?: string;
  sends?: number;
}
export interface CandidateDetail {
  row: CandidateRow;
  registration: Record<string, string | number | null>;
  sets: { stage2: SetId | null; stage3: SetId | null };
  attempts: { stage: 2 | 3 | 4; attemptId: string; startedAt: number | null; submittedAt: number | null; status: string }[];
  stage2: Stage2Responses | null;
  stage3: EvaluationAttemptView | null;
  stage4: Stage4ResponseRow[];
  report: FinalReport | null;
  reportStatus: DashboardStatus;
  proctoring: AdminProctoring;
  retries: RetryRequestView[];
  activity: AuditEntry[];
  resultEmail: ResultEmailStatus;
}

// ------------------------------------------------------------------ Student retry requests
export interface StudentRetryView {
  stage: 2 | 3 | 4;
  status: "pending" | "approved" | "rejected" | "used";
  requestedAt: number;
  decidedAt?: number;
}

/** A question as the admin Assessment editor shows it. Only wording and answer keys are editable, never structure. */
export interface EditableQuestion {
  stage: 2 | 3 | 4;
  id: string;
  /** "Set A", "Part C — Situational Judgement", … */
  group: string;
  /** Short description for the list, e.g. category and difficulty. */
  label: string;
  fields: { key: string; label: string; value: string; multiline: boolean }[];
  options: { id: string; text: string }[];
  /** The answer key: an option id (choices given) or a typed value. Null when the question has no key. */
  correct: { value: string; choices: string[] | null; locked?: boolean } | null;
  edited: { at: number; by: string } | null;
}
export interface QuestionEdit {
  stage: 2 | 3 | 4;
  id: string;
  fields: Record<string, string>;
  options?: Record<string, string>;
  correct?: string;
}
