export const stage4Sections = [
  { code: "A", name: "IPIP–HEXACO Personality Inventory", questions: 60, minutes: 12 },
  { code: "B", name: "Response-Quality Checks", questions: 8, minutes: 3 },
  { code: "C", name: "BFSI Situational Judgement", questions: 15, minutes: 15 },
  { code: "D", name: "Career & Professional Behaviour", questions: 10, minutes: 5 },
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

export const ipipAcknowledgement = {
  text: "Personality assessment adapted from the public-domain IPIP–HEXACO scales, based on the research of Michael C. Ashton, Kibeom Lee and Lewis R. Goldberg (2007).",
  sourceLabel: "International Personality Item Pool — ipip.ori.org",
  sourceUrl: "https://ipip.ori.org/",
};

/** Descriptive Stage 4 profile. It has no pass, fail or eligibility outcome. */
export interface Stage4Report {
  bankVersion: string;
  required: number;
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
  behaviour: Stage4Score[];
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
