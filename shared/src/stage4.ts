export const stage4Sections = [
  { code: "A", name: "HEXACO Personality Assessment", questions: 60, minutes: 12 },
  { code: "B", name: "Response-Quality Checks", questions: 8, minutes: 3 },
  { code: "C", name: "BFSI Situational Judgement", questions: 15, minutes: 15 },
  { code: "D", name: "Career Motivation & Ambition", questions: 10, minutes: 5 },
] as const;

export interface Stage4Question {
  id: string;
  text: string;
  options: { id: string; text: string }[];
}

export interface Stage4Score {
  name: string;
  score: number | null;
  maximum: number;
  band: string;
  answered: number;
  questions: number;
}

export interface WebinarDecision {
  status: "Eligible for Webinar" | "Not Eligible for Webinar" | "Assessment Incomplete";
  requiredAnswers: number;
  checks: { name: string; score: number | null; maximum: number; minimum: number }[];
  reasons: string[];
  lowResponseConfidence: boolean;
}

export interface Stage4Report {
  webinarEligibility: WebinarDecision;
  answered: number;
  personality: Stage4Score[];
  confidence: {
    answered: number;
    score: number | null;
    band: string;
    deductions: { check: string; points: number }[];
    unavailable: string[];
  };
  judgement: Stage4Score;
  competencies: Stage4Score[];
  redFlags: number;
  career: Stage4Score[];
  sector: string | null;
  role: string | null;
}

export interface Stage4ReviewView {
  report: Stage4Report;
}

export interface Stage4View {
  candidate: { fullName: string; rollNumber: string };
  serverNow: number;
  internal: boolean;
  attempt?: {
    id: string;
    section: number;
    index: number;
    revision: number;
    expiresAt: number;
    progress?: number;
    marked?: string[];
    questions?: Stage4Question[];
    answers?: Record<string, string>;
    submittedAt?: number;
  };
}
