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
  marks: number | null;
  criteria?: { criterion: string; marks: number }[];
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
  totalMarks: number | null;
  answered: number;
  words: number;
  feedback?: string;
  strengths?: string;
  improvements?: string;
}
export interface WrittenView {
  serverNow: number;
  student: { fullName: string; rollNumber: string; college: string };
  selection: "manual" | "random";
  progression: {
    prototypeDirect?: boolean;
    simulated: boolean;
  };
  attempt?: {
    id: string;
    setId: SetId;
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
