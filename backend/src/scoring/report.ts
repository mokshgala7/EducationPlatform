/** Automatic final-report generation and dashboard state (Revision 3). Runs server-side only. */
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import type {
  CategoryResult, Dashboard, DashboardStatus, DashboardStudent, FinalReport, GroupResult, ParameterResult, Stage2Review, TraitResult,
} from "@bfsi/validation";
import { Student } from "../student";
import { attempts, bankFor, cohortId, ExamError } from "../assessment/store";
import { outcomes, type Attempt } from "../assessment/domain";
import { written, type WrittenAttempt } from "../stage3/store";
import { stage4Attempts, type Stage4Attempt } from "../stage4/store";
import { stage4Report } from "../stage4/scoring";
import { scoringConfig, type ScoringConfig } from "./config";
import { classify, combine, stage2Scores, stage3Case, stage4Scores, type Stage3CaseResult, type Stage3Scores } from "./engine";
import { Q, ZERO, display, sum } from "./rational";

interface StoredReport {
  _id: string;
  studentId: string;
  cohort: string;
  fingerprint: string;
  configVersion: string;
  generatedAt: number;
  report: FinalReport;
}
export const finalReports = () => mongoose.connection.db!.collection<StoredReport>("finalReports");
export async function initReports() {
  await finalReports().createIndex({ studentId: 1, generatedAt: -1 });
}

export function requireConfig(): ScoringConfig {
  const cfg = scoringConfig();
  if (!cfg) throw new ExamError(503, "The scoring configuration is unavailable.");
  return cfg;
}

// ------------------------------------------------------------------ Stage-specific adapters
export async function stage2For(cfg: ScoringConfig, a: Attempt) {
  if (a.bankVersion !== cfg.stage2.bankVersion) return null;
  const qs = await bankFor(a.bankVersion, a.setId);
  return stage2Scores(cfg, a.setId, outcomes(a, qs));
}
export async function stage2Review(a: Attempt): Promise<Stage2Review> {
  const cfg = scoringConfig();
  const answered = Object.values(a.responses).filter(r => r.answer.trim()).length;
  const base = { answered, unanswered: a.order.length - answered, configVersion: cfg?.meta.configVersion ?? null };
  const scores = cfg ? await stage2For(cfg, a) : null;
  if (!cfg || !scores) return { ...base, parameters: [], overallPersonality: null, workingMemory: null };
  return {
    ...base,
    parameters: Object.entries(scores.parameters).sort(([x], [y]) => x.localeCompare(y))
      .map(([id, score]) => ({ id, name: cfg.parameters[id].name, score: display(score) })),
    overallPersonality: display(scores.overallPersonality),
    workingMemory: display(scores.workingMemory),
  };
}
type StoredLine = NonNullable<WrittenAttempt["evaluation"]>["lines"][number];
export function stage3For(cfg: ScoringConfig, a: WrittenAttempt): (Stage3Scores & { legacy: boolean }) | null {
  if (a.evaluation?.status !== "evaluated") return null;
  let legacy = false;
  const cases: Stage3CaseResult[] = a.order.map(questionId => {
    const line: StoredLine | undefined = a.evaluation!.lines.find(l => l.questionId === questionId);
    if (line?.levels && line.approachIndex !== undefined)
      return stage3Case(cfg, { questionId, approachIndex: line.approachIndex, levels: line.levels });
    if (line?.criteria?.length === 5) { // evaluated before Revision 3 with typed criterion marks
      legacy = true;
      const criterionMarks = line.criteria.map(c => Q.of(c.exact ?? c.marks));
      const marks = sum(criterionMarks);
      return { questionId, raw: marks, ceiling: marks, criterionMarks, marks };
    }
    return stage3Case(cfg, { questionId, approachIndex: null, levels: null });
  });
  let p11 = ZERO, p12 = ZERO;
  for (const c of cases) cfg.stage3.cases[c.questionId].criteria.forEach((cr, i) => {
    if (cr.parameter === "P12") p12 = p12.add(c.criterionMarks[i]);
    else p11 = p11.add(c.criterionMarks[i]);
  });
  const marks = sum(cases.map(c => c.marks));
  return { P11: p11.mul(10).div(cfg.stage3.parameterMaxima.P11), P12: p12.mul(10).div(cfg.stage3.parameterMaxima.P12),
    score10: marks.div(150), marks, cases, legacy };
}
const stage4Answers = (a: Stage4Attempt) =>
  Object.fromEntries(Object.entries(a.answers).map(([id, v]) => [id, v.optionId]));

// ------------------------------------------------------------------ Loading a student's attempts
interface Inputs {
  stage2: Attempt | null;
  stage3: WrittenAttempt | null;
  stage4: Stage4Attempt | null;
}
async function inputsFor(studentId: string): Promise<Inputs> {
  const cohort = cohortId();
  const stage2 = await attempts().findOne({ studentId, cohort });
  const stage3 = (await written().find({ studentId, cohort }).sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
  const ids = [`prototype:${cohort}:${studentId}`, ...(stage3 ? [stage3._id] : [])];
  const stage4 = (await stage4Attempts().find({ $or: [{ studentId }, { _id: { $in: ids } }] })
    .sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
  return { stage2, stage3, stage4 };
}
function progress({ stage2, stage3, stage4 }: Inputs) {
  return {
    stage2: stage2?.status === "submitted",
    stage3: !stage3?.submittedAt ? "missing" as const : stage3.evaluation?.status === "evaluated" ? "evaluated" as const : "submitted" as const,
    stage4: Boolean(stage4?.submittedAt),
  };
}
/** Bump when the report rules change, so stored reports are rebuilt. */
const REPORT_RULES = "quadrant-from-scores-only-v1";
const fingerprint = (cfg: ScoringConfig, { stage2, stage3, stage4 }: Inputs) => JSON.stringify([
  cfg.meta.configVersion, REPORT_RULES, stage2?._id, stage2?.submittedAt, stage3?._id, stage3?.evaluation?.evaluatedAt, stage4?._id, stage4?.submittedAt,
]);

// ------------------------------------------------------------------ Report assembly
const PERSONAL_DEVELOPMENT = ["P05", "P06", "P08", "P10", "P13", "P14", "P16", "P17", "P18", "P19", "P20"];
async function buildReport(cfg: ScoringConfig, student: { _id: unknown; fullName: string; rollNumber: string; college?: string }, inputs: Inputs): Promise<FinalReport> {
  const { stage2, stage3, stage4 } = inputs;
  const s2 = stage2 ? await stage2For(cfg, stage2) : null;
  const s3 = stage3 ? stage3For(cfg, stage3) : null;
  const s4 = stage4 && stage4.bankVersion ? stage4Scores(cfg, stage4.bankVersion, stage4Answers(stage4)) : null;
  const profile = stage4 ? stage4Report(stage4.bank, stage4.answers, stage4.timing, stage4.bankVersion ?? "superseded-hexaco-60") : null;
  const combined = combine(cfg, s2, s3, s4);
  const extra: string[] = [];
  if (stage2 && !s2) extra.push("Stage 2 was completed on a question bank that this configuration does not score.");
  if (stage4 && !s4) extra.push(stage4.bankVersion === "synthetic-demo"
    ? "Stage 4 was completed on the synthetic demo questionnaire, which cannot be scored."
    : "Stage 4 was completed on the superseded HEXACO-60 bank, which Revision 3 does not score.");
  const confidenceScore = profile?.confidence.score ?? null;
  const classification = classify(cfg, combined, confidenceScore, extra);

  const parameters: ParameterResult[] = combined.parameters.map(p => ({
    id: p.id, name: cfg.parameters[p.id].name, score: display(p.score),
    components: p.components.map(c => ({ stage: c.stage, weight: c.weight, score: display(c.score) })),
    evidenceType: cfg.parameters[p.id].evidenceType, status: cfg.parameters[p.id].status,
    limitedEvidence: cfg.parameters[p.id].limitedEvidence, missing: p.missing,
  }));
  const byId = Object.fromEntries(combined.parameters.map(p => [p.id, p]));
  const categories: CategoryResult[] = combined.categories.map(c => ({ name: c.name, score: display(c.score), weights: c.weights }));
  const traits: TraitResult[] = (s4?.traits ?? []).map(t => ({
    code: t.code, name: t.name, mean: display(t.mean), score10: display(t.score10), answered: t.answered, questions: t.questions,
    descriptiveOnly: t.descriptiveOnly,
  }));
  const group = (section: "C" | "D"): GroupResult[] => (s4?.groups ?? []).filter(g => g.section === section)
    .map(g => ({ name: g.name, parameter: g.parameter, score10: display(g.score10), answered: g.answered, questions: g.questions }));

  const ranked = combined.parameters.filter(p => p.id !== "P04" && p.score !== null);
  const strengths = [...ranked].filter(p => p.score!.gte(8)).sort((a, b) => b.score!.cmp(a.score!)).slice(0, 5)
    .map(p => `${cfg.parameters[p.id].name} (${p.score!.truncate(2)})`);
  const development = [...ranked].filter(p => p.score!.lt("13/2")).sort((a, b) => a.score!.cmp(b.score!)).slice(0, 5)
    .map(p => `${cfg.parameters[p.id].name} (${p.score!.truncate(2)})`);
  if (s4?.redFlags) development.push(`Ethics and compliance judgement: ${s4.redFlags} situational response(s) chose an unsafe or non-compliant action.`);
  const strongest = combined.categories.filter(c => c.score?.gte(7)).sort((a, b) => b.score!.cmp(a.score!)).slice(0, 2).map(c => c.name);

  const p04 = byId.P04.score;
  const focus = PERSONAL_DEVELOPMENT.filter(id => byId[id].score?.lt(7)).sort((a, b) => byId[a].score!.cmp(byId[b].score!))
    .map(id => cfg.parameters[id].name);
  for (const t of s4?.traits ?? [])
    if (["H", "C", "A"].includes(t.code) && t.score10?.lt(7)) focus.push(`${t.name} (personality component of overall personality)`);
  if (s2?.overallPersonality?.lt(7)) focus.push("Workplace judgement scenarios (Stage 2 component of overall personality)");

  const limitations = [
    ...combined.parameters.filter(p => cfg.parameters[p.id].limitedEvidence)
      .map(p => `${cfg.parameters[p.id].name}: ${cfg.parameters[p.id].status.toLowerCase()} (${cfg.parameters[p.id].evidenceType.toLowerCase()} evidence).`),
    "Openness to experience and agreeableness are personality-based (IPIP trait) scores, not observed behaviour.",
    "The 60 personality statements are a customised selection from the public-domain IPIP–HEXACO scales. They are not the HEXACO-60 and have not been validated as a short form.",
    "Stage 3 scores depend on a single human evaluator's judgement.",
  ];
  if (stage2?.showAnswers) limitations.push("Stage 2 was taken in prototype demonstration mode with answers visible.");
  if (s3?.legacy) limitations.push("Stage 3 was evaluated with typed criterion marks before the level-based rubric was introduced.");
  for (const p of combined.parameters) if (p.missing.length) limitations.push(`${cfg.parameters[p.id].name}: no ${p.missing.map(s => "Stage " + s[1]).join(" or ")} evidence available.`);
  if (profile && profile.answered < profile.required) limitations.push(`Stage 4: ${profile.required - profile.answered} of ${profile.required} questions unanswered.`);

  const total = combined.combined;
  return {
    configVersion: cfg.meta.configVersion,
    generatedAt: Date.now(),
    student: { id: String(student._id), fullName: student.fullName, rollNumber: student.rollNumber, college: student.college },
    sources: {
      ...(stage2 && { stage2: { attemptId: stage2._id, setId: stage2.setId, bankVersion: stage2.bankVersion, demonstration: stage2.showAnswers } }),
      ...(stage3 && { stage3: { attemptId: stage3._id, setId: stage3.setId, evaluatedAt: stage3.evaluation?.evaluatedAt, score10: display(s3?.score10 ?? null) } }),
      ...(stage4 && { stage4: { attemptId: stage4._id, bankVersion: stage4.bankVersion ?? "superseded-hexaco-60", submittedAt: stage4.submittedAt } }),
    },
    parameters: parameters.filter(p => p.id !== "P04"),
    overallPersonality: parameters.find(p => p.id === "P04")!,
    categories,
    combined: display(total),
    percentage: display(total && total.mul(2)),
    classification: {
      status: classification.status, indicativeQuadrant: classification.indicativeQuadrant,
      boundary: classification.boundaryReasons.length > 0, boundaryReasons: classification.boundaryReasons, reasons: classification.reasons,
    },
    traits,
    situational: group("C"),
    behaviour: group("D"),
    workingMemory: display(s2?.workingMemory ?? null),
    strongestTendencies: strongest,
    strengths,
    developmentAreas: development,
    confidence: profile
      ? { score: profile.confidence.score, band: profile.confidence.band, deductions: profile.confidence.deductions, unavailable: profile.confidence.unavailable }
      : { score: null, band: "Unavailable", deductions: [], unavailable: ["Stage 4 not submitted"] },
    evidenceLimitations: [...new Set(limitations)],
    personalityDevelopmentCourse: p04 === null
      ? { recommended: null, reason: "Overall personality could not be scored.", focusAreas: [] }
      : p04.lt(7)
        ? { recommended: true, reason: `Overall personality ${p04.truncate(2)} is below 7.00.`, focusAreas: [...new Set(focus)] }
        : { recommended: false, reason: `Overall personality ${p04.truncate(2)} meets the 7.00 benchmark.`, focusAreas: [] },
    disclaimer: cfg.classification.disclaimer,
  };
}

// ------------------------------------------------------------------ Public API
export interface StudentState {
  status: DashboardStatus;
  stages: DashboardStudent["stages"];
  report: FinalReport | null;
}
/** Generates (or reuses) the final report once all four stages are complete and Stage 3 is evaluated. */
export async function refreshFinalReport(studentId: string): Promise<StudentState> {
  const cfg = requireConfig();
  const student = await Student.findById(studentId, "fullName rollNumber college").lean();
  if (!student) throw new ExamError(404, "Student not found.");
  const inputs = await inputsFor(studentId);
  const stages = progress(inputs);
  if (!stages.stage2 || stages.stage3 === "missing" || !stages.stage4) return { status: "IN_PROGRESS", stages, report: null };
  if (stages.stage3 !== "evaluated") return { status: "AWAITING_STAGE3_EVALUATION", stages, report: null };
  const print = fingerprint(cfg, inputs);
  const id = createHash("sha256").update(studentId + "\n" + print).digest("hex");
  let stored = await finalReports().findOne({ _id: id });
  if (!stored) {
    const report = await buildReport(cfg, student, inputs);
    stored = { _id: id, studentId, cohort: cohortId(), fingerprint: print, configVersion: cfg.meta.configVersion, generatedAt: report.generatedAt, report };
    try {
      await finalReports().insertOne(stored);
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      stored = (await finalReports().findOne({ _id: id }))!;
    }
  }
  return { status: stored.report.classification.status, stages, report: stored.report };
}

export async function dashboard(): Promise<Dashboard> {
  const cfg = requireConfig();
  const cohort = cohortId();
  const ids = new Set<string>([
    ...(await attempts().distinct("studentId", { cohort })).map(String),
    ...(await written().distinct("studentId", { cohort })).map(String),
    ...(await stage4Attempts().distinct("studentId", { studentId: { $exists: true } })).map(String),
  ]);
  const students = await Student.find({ _id: { $in: [...ids].filter(id => mongoose.isValidObjectId(id)) } }, "fullName rollNumber").lean();
  const counts = Object.fromEntries((["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS", "PROVISIONAL_LOW_CONFIDENCE",
    "NOT_CLASSIFIED_INSUFFICIENT", "AWAITING_STAGE3_EVALUATION", "IN_PROGRESS"] as DashboardStatus[]).map(s => [s, 0])) as Dashboard["counts"];
  const rows: DashboardStudent[] = [];
  for (const student of students) {
    const state = await refreshFinalReport(String(student._id));
    counts[state.status]++;
    rows.push({
      studentId: String(student._id), fullName: student.fullName, rollNumber: student.rollNumber, status: state.status,
      indicativeQuadrant: state.report?.classification.indicativeQuadrant ?? null,
      combined: state.report?.combined?.display ?? null, boundary: state.report?.classification.boundary ?? false,
      stages: state.stages, reportAvailable: Boolean(state.report),
    });
  }
  rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return { configVersion: cfg.meta.configVersion, counts, students: rows };
}

/**
 * Report state for many students with a few bulk queries (for the admin portal's lists and counts). Stored reports
 * are reused when their inputs are unchanged; a missing or outdated report is generated through refreshFinalReport.
 */
export async function reportStates(studentIds: string[]): Promise<Map<string, StudentState>> {
  const cfg = requireConfig();
  const cohort = cohortId();
  const wanted = new Set(studentIds);
  const s2 = await attempts().find({ cohort, studentId: { $in: studentIds } },
    { projection: { studentId: 1, status: 1, submittedAt: 1, startedAt: 1 } }).toArray();
  const s3 = await written().find({ cohort, studentId: { $in: studentIds } },
    { projection: { studentId: 1, submittedAt: 1, startedAt: 1, "evaluation.status": 1, "evaluation.evaluatedAt": 1 } })
    .sort({ startedAt: 1 }).toArray();
  const stage3By = new Map(s3.map(a => [a.studentId, a])); // latest wins
  const s4ids = [...wanted].flatMap(id => [`prototype:${cohort}:${id}`, ...(stage3By.get(id) ? [stage3By.get(id)!._id] : [])]);
  const s4 = await stage4Attempts().find({ $or: [{ studentId: { $in: studentIds } }, { _id: { $in: s4ids } }] },
    { projection: { studentId: 1, submittedAt: 1, startedAt: 1 } }).sort({ startedAt: 1 }).toArray();
  const stage2By = new Map(s2.map(a => [a.studentId, a]));
  const owner = new Map(s3.map(a => [a._id, a.studentId]));
  const stage4By = new Map<string, Stage4Attempt>();
  for (const a of s4) {
    const id = a.studentId ?? (a._id.startsWith("prototype:") ? a._id.split(":").pop()! : owner.get(a._id));
    if (id && wanted.has(id)) stage4By.set(id, a as Stage4Attempt);
  }
  const states = new Map<string, StudentState>();
  const reportIds = new Map<string, string>();
  for (const id of wanted) {
    const inputs = { stage2: (stage2By.get(id) ?? null) as Attempt | null, stage3: (stage3By.get(id) ?? null) as WrittenAttempt | null,
      stage4: stage4By.get(id) ?? null };
    const stages = progress(inputs);
    if (!stages.stage2 || stages.stage3 === "missing" || !stages.stage4) states.set(id, { status: "IN_PROGRESS", stages, report: null });
    else if (stages.stage3 !== "evaluated") states.set(id, { status: "AWAITING_STAGE3_EVALUATION", stages, report: null });
    else reportIds.set(createHash("sha256").update(id + "\n" + fingerprint(cfg, inputs)).digest("hex"), id);
  }
  const stored = await finalReports().find({ _id: { $in: [...reportIds.keys()] } }).toArray();
  for (const doc of stored) {
    const id = reportIds.get(doc._id)!;
    states.set(id, { status: doc.report.classification.status, stages: progress({ stage2: stage2By.get(id) as Attempt,
      stage3: stage3By.get(id) as WrittenAttempt, stage4: stage4By.get(id)! }), report: doc.report });
    reportIds.delete(doc._id);
  }
  for (const id of reportIds.values()) states.set(id, await refreshFinalReport(id));
  return states;
}
