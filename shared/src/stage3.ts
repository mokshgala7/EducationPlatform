import type { ScoreValue } from "./competency";
import type { SetId } from "./assessment";
export const STAGE_2_DURATION_SECONDS = 35 * 60;
export const STAGE_3_DURATION_SECONDS = 20 * 60;
export const minimumWords = 75;
export function countWords(text: string) {
  return text
    .trim()
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}
const formattingTags = new Set(["b", "strong", "i", "em", "u", "ul", "ol", "li", "br", "p", "div"]);
/**
 * Keeps only basic formatting in a Stage 3 answer (bold, italic, underline, lists, paragraphs and line breaks).
 * Every tag is rebuilt without attributes and all other markup is shown as plain text, so the result is safe to
 * display. Used by the browser before saving and again by the server before storing.
 */
export function sanitizeAnswerHtml(input: string) {
  let out = "";
  for (const m of input.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>|[^<]+|</g)) {
    if (m[0].startsWith("<!--")) continue;
    if (m[2]) {
      const tag = m[2].toLowerCase();
      if (formattingTags.has(tag)) out += tag === "br" ? "<br>" : `<${m[1]}${tag}>`;
      continue;
    }
    out += m[0] === "<" ? "&lt;"
      : m[0].replace(/&(?!(?:amp|lt|gt|quot|#39|#x27|nbsp);)/g, "&amp;").replace(/>/g, "&gt;");
  }
  return out;
}
/** Plain text shown as formatted text (for answers saved before formatting existed). */
export function textToAnswerHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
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
  /** The same answer with formatting (filtered by sanitizeAnswerHtml). Absent for answers without formatting. */
  html?: string;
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
