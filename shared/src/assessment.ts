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
  category: string;
  visual: string | null;
  kind: string;
  memory: Memory | null;
  options: { id: string; text: string }[];
  hint?: { answer: string; explanation: string };
}
export interface Detail {
  item: Item;
  response: string;
  correct: string;
  explanation: string;
  earned: number;
  maximum: number;
  status: "correct" | "incorrect" | "unanswered";
}
export interface Score {
  total: number;
  answered: number;
  correct: number;
  categories: { name: string; earned: number; maximum: number }[];
  details: Detail[];
}
export interface Qualification {
  mode: "threshold" | "top_n";
  status: "qualified" | "not_qualified" | "pending" | "tie";
  limit: number;
  rank?: number;
  finalisedAt?: number;
  version: string;
}
export interface ExamView {
  prototypeDirect?: boolean;
  student: { fullName: string; rollNumber: string; college: string };
  stage: "instructions" | "exam" | "result";
  serverNow: number;
  attempt?: {
    id: string;
    setId: SetId;
    expiresAt: number;
    startedAt: number;
    index: number;
    revision: number;
    questions: Item[];
    responses: Record<string, ResponseState>;
    locked: number[];
    exposure?: { type: Memory; value?: string; until: number };
    showAnswers: boolean;
    result?: Omit<Score, "details">;
    qualification?: Qualification;
    submittedAt?: number;
  };
}
export const blankResponse = (): ResponseState => ({
  answer: "",
  eliminated: [],
  marked: false,
});
