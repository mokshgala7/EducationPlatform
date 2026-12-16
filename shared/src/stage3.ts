import type { ScoreValue } from "./competency";
import type { SetId } from "./assessment";
export const STAGE_2_DURATION_SECONDS = 35 * 60;
export const STAGE_3_DURATION_SECONDS = 20 * 60;
export const minimumWords = 100;
export function countWords(text: string) {
  return text
    .trim()
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}
export interface ReferenceAnswer {
  expected: string;
  model: string;
  elements: string;
  explanation: string;
}
export interface CaseQuestion {
  id: string;
  title: string;
  category: string;
  marks: number;
  concepts: { title: string; text: string }[];
  question: string;
  reference?: ReferenceAnswer;
}
export interface WrittenResponse {
  saveId?: string;
  text: string;
  marked: boolean;
  words: number;
}
export interface EvaluationLine {
  questionId: string;
  /** Case marks after the approach ceiling (exact value in `exact`). */
  marks: number | null;
  exact?: string;
  approachIndex?: number | null;
  tier?: string;
  levels?: number[];
  criteria?: { criterion: string; marks: number; exact?: string; level?: number }[];
  feedback?: string;
}
export interface WrittenEvaluation {
  status: "pending" | "evaluated";
  totalMarks: number | null;
  lines: EvaluationLine[];
  feedback?: string;
  strengths?: string;
  improvements?: string;
  evaluatedAt?: number;
}
export interface WrittenReview {
  student: WrittenView["student"];
  /** Stage 3 score out of 10; null until manual evaluation is complete. */
  score10: ScoreValue | null;
  learningAbility: ScoreValue | null;
  criticalThinking: ScoreValue | null;
  answered: number;
  words: number;
  feedback?: string;
  strengths?: string;
  improvements?: string;
}
export interface WrittenView {
  serverNow: number;
  student: { fullName: string; rollNumber: string; college: string };
  /** Students start with an administrator-issued access code that fixes the question set. */
  selection: "code";
  progression: {
    prototypeDirect?: boolean;
    simulated: boolean;
  };
  attempt?: {
    id: string;
    /** Sent only to authorised testers: the question set is never revealed to students. */
    setId?: SetId;
    index: number;
    revision: number;
    startedAt: number;
    expiresAt: number;
    submittedAt?: number;
    showAnswers: boolean;
    questions: CaseQuestion[];
    responses: Record<string, WrittenResponse>;
  };
}
