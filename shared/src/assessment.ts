import type { ScoreValue } from "./competency";
export const blueprint = [
  ["Reasoning ability", 10, 300],
  ["Business acumen", 7, 220],
  ["Financial acumen", 7, 220],
  ["Overall personality (workplace judgement)", 6, 160],
  ["Empathy", 5, 140],
  ["Leadership", 6, 200],
  ["Ownership", 5, 160],
  ["Work ethics", 4, 100],
] as const;
export type SetId = "A" | "B" | "C";
export type Memory = "number" | "word";
export interface ResponseState {
  answer: string;
  eliminated: string[];
  marked: boolean;
}
export interface Item {
  id: string;
  stem: string;
  /** Admin-only: present in stored results, never in questions sent to students. */
  category?: string;
  visual: string | null;
  /** API path of the diagram for students (no question-set information); option tiles append "/<option id>". */
  visualUrl?: string;
  /** True when each answer option is a diagram tile. */
  visualOptions?: boolean;
  kind: string;
  memory: Memory | null;
  /** True for calculation questions: the on-screen calculator is offered. */
  calculator?: boolean;
  options: { id: string; text: string }[];
  hint?: { answer: string; explanation: string };
}
export interface Detail {
  item: Item;
  response: string;
  correct: string;
  explanation: string;
  /** Internal difficulty weight (20 / 40 / 60). Not a reported score. */
  marks: number;
  status: "correct" | "incorrect" | "unanswered";
}
/** Stored Stage 2 item results. The legacy 1,500-mark total and qualification are no longer produced. */
export interface Stage2Responses {
  /** Format version, e.g. "stage2-responses-r3". */
  version: string;
  answered: number;
  details: Detail[];
}
/** Stage 2 contribution to the unified competency framework, out of 10 (developer review only). */
export interface Stage2Review {
  answered: number;
  unanswered: number;
  configVersion: string | null;
  parameters: { id: string; name: string; score: ScoreValue | null }[];
  overallPersonality: ScoreValue | null;
  workingMemory: ScoreValue | null;
}
export interface ExamView {
  prototypeDirect?: boolean;
  student: { fullName: string; rollNumber: string; college: string };
  stage: "instructions" | "exam" | "result";
  serverNow: number;
  attempt?: {
    id: string;
    /** Sent only to testers and in the key-protected developer review: never revealed to students. */
    setId?: SetId;
    expiresAt: number;
    startedAt: number;
    index: number;
    revision: number;
    questions: Item[];
    responses: Record<string, ResponseState>;
    locked: number[];
    exposure?: { type: Memory; value?: string; until: number };
    showAnswers: boolean;
    result?: Stage2Review;
    submittedAt?: number;
  };
}
export const blankResponse = (): ResponseState => ({
  answer: "",
  eliminated: [],
  marked: false,
});
