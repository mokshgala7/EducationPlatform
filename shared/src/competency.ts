/** Unified competency framework types (Revision 3). Scores are sent as truncated display strings plus exact rationals. */
export interface ScoreValue {
  /** Truncated to two decimals, never rounded. */
  display: string;
  /** Exact rational value, e.g. "151/20". */
  exact: string;
}

export const quadrants = {
  PLUS_PLUS: { symbol: "++", name: "Must Want" },
  PLUS_MINUS: { symbol: "+−", name: "Keep" },
  MINUS_PLUS: { symbol: "−+", name: "Conditional Keep" },
  MINUS_MINUS: { symbol: "−−", name: "Eliminated" },
} as const;
export type Quadrant = keyof typeof quadrants;
export type ClassificationStatus = Quadrant | "NOT_CLASSIFIED_INSUFFICIENT";
export type DashboardStatus = ClassificationStatus | "AWAITING_STAGE3_EVALUATION" | "IN_PROGRESS";
export const statusLabels: Record<DashboardStatus, string> = {
  PLUS_PLUS: "++ Must Want",
  PLUS_MINUS: "+− Keep",
  MINUS_PLUS: "−+ Conditional Keep",
  MINUS_MINUS: "−− Eliminated",
  NOT_CLASSIFIED_INSUFFICIENT: "Not classified – too many unanswered questions",
  AWAITING_STAGE3_EVALUATION: "Awaiting Stage 3 evaluation",
  IN_PROGRESS: "Assessment in progress",
};

export interface StageComponent {
  stage: "S2" | "S3" | "S4";
  weight: number;
  score: ScoreValue | null;
}
export interface ParameterResult {
  id: string;
  name: string;
  score: ScoreValue | null;
  components: StageComponent[];
  status: string;
  missing: string[];
}
export interface CategoryResult {
  name: string;
  score: ScoreValue | null;
  weights: Record<string, number>;
}
export interface TraitResult {
  code: string;
  name: string;
  mean: ScoreValue | null;
  score10: ScoreValue | null;
  answered: number;
  questions: number;
  descriptiveOnly: boolean;
}
export interface GroupResult {
  name: string;
  parameter: string;
  score10: ScoreValue | null;
  answered: number;
  questions: number;
}
export interface FinalReport {
  configVersion: string;
  generatedAt: number;
  student: { id: string; fullName: string; rollNumber: string; college?: string };
  sources: {
    stage2?: { attemptId: string; setId: string; bankVersion: string; demonstration: boolean };
    stage3?: { attemptId: string; setId: string; evaluatedAt?: number; score10: ScoreValue | null };
    stage4?: { attemptId: string; bankVersion: string; submittedAt?: number };
  };
  parameters: ParameterResult[];
  overallPersonality: ParameterResult;
  categories: CategoryResult[];
  combined: ScoreValue | null;
  percentage: ScoreValue | null;
  classification: {
    status: ClassificationStatus;
    indicativeQuadrant: Quadrant | null;
    boundary: boolean;
    boundaryReasons: string[];
    reasons: string[];
  };
  traits: TraitResult[];
  situational: GroupResult[];
  behaviour: GroupResult[];
  workingMemory: ScoreValue | null;
  strongestTendencies: string[];
  strengths: string[];
  developmentAreas: string[];
  personalityDevelopmentCourse: { recommended: boolean | null; reason: string; focusAreas: string[] };
  disclaimer: string;
}
export interface DashboardStudent {
  studentId: string;
  fullName: string;
  rollNumber: string;
  status: DashboardStatus;
  indicativeQuadrant?: Quadrant | null;
  combined?: string | null;
  boundary?: boolean;
  stages: { stage2: boolean; stage3: "missing" | "submitted" | "evaluated"; stage4: boolean };
  reportAvailable: boolean;
}
export interface Dashboard {
  configVersion: string;
  counts: Record<DashboardStatus, number>;
  students: DashboardStudent[];
}

export const evaluationLevels = [
  { level: 4, label: "Excellent" },
  { level: 3, label: "Good" },
  { level: 2, label: "Satisfactory" },
  { level: 1, label: "Poor" },
  { level: 0, label: "Incorrect" },
] as const;
export interface EvaluationQueueItem {
  attemptId: string;
  studentId: string;
  fullName: string;
  rollNumber: string;
  setId: string;
  submittedAt: number;
  status: "pending" | "evaluated";
  answered: number;
  ai: AiMarkingState;
}
/** Automatic (Claude) marking of a Stage 3 attempt. "off": no API key configured. */
export interface AiMarkingState { status: "off" | "queued" | "working" | "done" | "failed"; model?: string; error?: string; at?: number; tries?: number }
export interface EvaluationCaseView {
  id: string;
  title: string;
  difficulty: string;
  marks: number;
  question: string;
  concepts: { title: string; text: string }[];
  response: string;
  /** The answer with its formatting, already filtered to basic formatting tags. */
  responseHtml?: string;
  words: number;
  reference: { expected: string; model: string; elements: string; explanation: string };
  approaches: { index: number; approach: string; tier: string; ceilingPercent: string; ceiling: string; definition: string }[];
  criteria: { index: number; name: string; weightPct: number; maxMarks: number; parameter: string; anchors: string[] }[];
  saved?: { approachIndex: number | null; levels: number[]; marks: string; criterionMarks: string[]; feedback?: string; justifications?: string[] };
}
export interface EvaluationLineSnapshot {
  questionId: string;
  approachIndex: number | null;
  levels: number[];
  marks: string;
}
/** One marking or re-marking of a Stage 3 attempt. */
export interface EvaluationAuditEntry {
  at: number;
  evaluator: string;
  /** First 12 hex characters of the SHA-256 of the administrator key used. */
  keyFingerprint: string;
  action: "evaluated" | "revised";
  reason?: string;
  previous: EvaluationLineSnapshot[] | null;
  revised: EvaluationLineSnapshot[];
}
export interface EvaluationAttemptView {
  evaluatedBy?: string;
  evaluatedAt?: number;
  history: EvaluationAuditEntry[];
  attemptId: string;
  student: { fullName: string; rollNumber: string };
  setId: string;
  status: "pending" | "evaluated";
  ai: AiMarkingState;
  notes?: { strengths?: string; improvements?: string; feedback?: string };
  cases: EvaluationCaseView[];
  score10?: ScoreValue | null;
}
export interface LevelEvaluationLine {
  questionId: string;
  approachIndex: number;
  levels: number[];
  feedback?: string;
}

/**
 * The only results a student receives: the 20 competency parameter scores out of 10. Category scores, the combined
 * score, the classification, weightages, evaluator remarks and proctoring records are administrator-only.
 */
export interface StudentResults {
  status: "ready" | "awaiting_evaluation" | "in_progress" | "unavailable";
  stages: { stage2: boolean; stage3: boolean; stage4: boolean };
  /** While awaiting evaluation: "delayed" when automatic marking could not finish and the team will follow up. */
  marking?: "in_progress" | "delayed";
  generatedAt?: number;
  parameters?: { id: string; name: string; score: string | null }[];
}
