/** Administrator student records and the pseudonymised pilot-analysis export. Server-side only. */
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { blankResponse, countWords, type AdminStudentRecord, type FinalReport } from "@bfsi/validation";
import { Student } from "../student";
import { attempts, bankFor, cohortId, ExamError } from "../assessment/store";
import { evidence } from "../assessment/domain";
import { written } from "../stage3/store";
import { stage4Attempts, type Stage4Attempt } from "../stage4/store";
import { refreshFinalReport } from "../scoring/report";
import { scoringConfig } from "../scoring/config";

async function stage4For(studentId: string, stage3Id?: string) {
  const ids = [`prototype:${cohortId()}:${studentId}`, ...(stage3Id ? [stage3Id] : [])];
  return (await stage4Attempts().find({ $or: [{ studentId }, { _id: { $in: ids } }] })
    .sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
}
const stage4Count = (a: Stage4Attempt) => a.bank.flat().length;

export async function studentRecord(studentId: string): Promise<AdminStudentRecord> {
  if (!mongoose.isValidObjectId(studentId)) throw new ExamError(404, "Student not found.");
  const student = await Student.findById(studentId).lean();
  if (!student) throw new ExamError(404, "Student not found.");
  const cohort = cohortId();
  const s2 = await attempts().findOne({ studentId, cohort });
  const s3 = (await written().find({ studentId, cohort }).sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
  const s4 = await stage4For(studentId, s3?._id);
  const answered2 = s2 ? s2.order.filter(id => (s2.responses[id] ?? blankResponse()).answer.trim()).length : 0;
  const answered3 = s3 ? s3.order.filter(id => countWords(s3.responses[id]?.text ?? "")).length : 0;
  const answered4 = s4 ? Object.keys(s4.answers).length : 0;
  const r = student.registration;
  const evaluation = s3?.evaluation as (NonNullable<typeof s3>["evaluation"] & { evaluator?: string; evaluatedAt?: number }) | undefined;
  return {
    studentId,
    fullName: student.fullName,
    rollNumber: student.rollNumber,
    registeredAt: student.screening?.stage1?.submittedAt ? new Date(student.screening.stage1.submittedAt).getTime() : null,
    registration: r?.email ? {
      dateOfBirth: r.dateOfBirth ?? "", age: r.age ?? null, gender: r.gender ?? "", email: r.email ?? "", mobile: r.mobile ?? "",
      city: r.city ?? "", state: r.state ?? "", institution: r.institution ?? "",
      degree: r.degree === "Other" ? `Other – ${r.degreeOther ?? ""}` : r.degree ?? "",
      specialisation: r.specialisation ?? "", graduationYear: r.graduationYear ?? null, currentStatus: r.currentStatus ?? "",
    } : null,
    academic: {
      class10: student.academicQualifications?.class10Percentage ?? null,
      class12: student.academicQualifications?.class12Percentage ?? null,
    },
    stage2: s2 ? {
      attemptId: s2._id, setId: s2.setId, accessCode: s2.accessCode ?? null, startedAt: s2.startedAt, submittedAt: s2.submittedAt ?? null,
      status: s2.status, answered: answered2, unanswered: s2.order.length - answered2, testing: s2.showAnswers,
    } : null,
    stage3: s3 ? {
      attemptId: s3._id, setId: s3.setId, accessCode: s3.accessCode ?? null, startedAt: s3.startedAt, submittedAt: s3.submittedAt ?? null,
      answered: answered3, unanswered: s3.order.length - answered3,
      evaluation: evaluation?.status === "evaluated" ? "evaluated" : s3.submittedAt ? "pending" : "not_submitted",
      evaluator: evaluation?.evaluator ?? null, evaluatedAt: evaluation?.evaluatedAt ?? null, testing: s3.showAnswers,
    } : null,
    stage4: s4 ? {
      attemptId: s4._id, startedAt: s4.timing[0]?.startedAt ?? s4.startedAt, submittedAt: s4.submittedAt ?? null,
      answered: answered4, unanswered: stage4Count(s4) - answered4, bankVersion: s4.bankVersion ?? "superseded-hexaco-60",
    } : null,
  };
}

// ------------------------------------------------------------------ Pilot export
const mean = (v: number[]) => v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
function sd(v: number[]) {
  const m = mean(v);
  return m === null || v.length < 2 ? null : Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
const round = (x: number | null, d = 4) => x === null ? null : Number(x.toFixed(d));
function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: values.length, mean: round(mean(values)), sd: round(sd(values)),
    min: sorted[0] ?? null, median: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null, max: sorted.at(-1) ?? null };
}
/** Cronbach's alpha over respondents who answered every item. Null when fewer than three complete respondents. */
function cronbach(rows: number[][]) {
  const complete = rows.filter(r => r.every(v => Number.isFinite(v)));
  const k = complete[0]?.length ?? 0;
  if (complete.length < 3 || k < 2) return { alpha: null, n: complete.length, items: k };
  const variance = (v: number[]) => (sd(v) ?? 0) ** 2;
  const items = Array.from({ length: k }, (_, i) => variance(complete.map(r => r[i])));
  const total = variance(complete.map(r => r.reduce((s, x) => s + x, 0)));
  return { alpha: total ? round((k / (k - 1)) * (1 - items.reduce((s, x) => s + x, 0) / total), 3) : null, n: complete.length, items: k };
}
const ageBand = (age?: number | null) => age == null ? null : age < 18 ? "<18" : age <= 20 ? "18-20" : age <= 22 ? "21-22" : age <= 25 ? "23-25" : "26+";

/**
 * Pseudonymised data for independent pilot analysis. Names, roll numbers, email addresses, mobile numbers, dates of
 * birth and free-text answers are excluded; each student is identified by a stable one-way pseudonym.
 */
export async function pilotExport() {
  const cohort = cohortId();
  const cfg = scoringConfig();
  const salt = process.env.PILOT_EXPORT_SALT ?? "";
  const pid = (id: string) => createHash("sha256").update(`pilot:${cohort}:${salt}:${id}`).digest("hex").slice(0, 16);
  const ids = new Set<string>([
    ...(await attempts().distinct("studentId", { cohort })).map(String),
    ...(await written().distinct("studentId", { cohort })).map(String),
    ...(await stage4Attempts().distinct("studentId", { studentId: { $exists: true } })).map(String),
  ]);
  const students = await Student.find({ _id: { $in: [...ids].filter(id => mongoose.isValidObjectId(id)) } },
    "registration.age registration.gender registration.degree registration.currentStatus prototypeSession").lean();

  const rows: Record<string, unknown>[] = [];
  const stage2Items: Record<string, unknown>[] = [];
  const stage3Marks: Record<string, unknown>[] = [];
  const stage4Items: Record<string, unknown>[] = [];
  const traitRows: Record<string, number[][]> = {};
  const reports: FinalReport[] = [];
  for (const student of students) {
    const studentId = String(student._id);
    const p = pid(studentId);
    const s2 = await attempts().findOne({ studentId, cohort });
    const s3 = (await written().find({ studentId, cohort }).sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
    const s4 = await stage4For(studentId, s3?._id);
    let report: FinalReport | null = null;
    if (cfg) report = (await refreshFinalReport(studentId).catch(() => null))?.report ?? null;
    if (report) reports.push(report);
    if (s2) {
      const qs = await bankFor(s2.bankVersion, s2.setId);
      const details = s2.status === "submitted" && s2.result ? s2.result.details : evidence(s2, qs).details;
      details.forEach((d, position) => {
        const q = qs.find(x => x.id === d.item.id);
        stage2Items.push({ pid: p, set: s2.setId, itemId: d.item.id, position: position + 1, category: d.item.category,
          difficulty: q?.difficulty ?? null, weight: d.marks, status: d.status });
      });
    }
    if (s3?.evaluation?.status === "evaluated") {
      const audit = (s3 as unknown as { evaluationAudit?: { keyFingerprint: string; action: string }[] }).evaluationAudit ?? [];
      for (const line of s3.evaluation.lines as { questionId: string; approachIndex?: number | null; tier?: string; levels?: number[]; marks: number | null }[])
        stage3Marks.push({ pid: p, set: s3.setId, caseId: line.questionId, approachIndex: line.approachIndex ?? null, tier: line.tier ?? null,
          levels: line.levels ?? null, marks: line.marks, words: countWords(s3.responses[line.questionId]?.text ?? ""),
          evaluatorKey: audit.at(-1)?.keyFingerprint ?? null, revisions: audit.filter(x => x.action === "revised").length });
    }
    if (s4) {
      for (const [section, list] of s4.bank.entries()) for (const q of list) {
        const answer = s4.answers[q.id];
        const option = q.options.find(o => o.id === answer?.optionId);
        const value = option?.score ?? null;
        stage4Items.push({ pid: p, section: "ABCD"[section], itemId: q.id, trait: q.trait ?? null, reverse: q.reverse ?? false,
          parameter: q.parameter ?? null, value, keyedValue: value !== null && q.reverse ? 6 - value : value,
          activeMs: answer?.activeMs ?? null, answered: Boolean(answer) });
      }
      for (const q of s4.bank[0] ?? []) if (q.trait) traitRows[q.trait] ??= [];
      const byTrait: Record<string, number[]> = {};
      for (const q of s4.bank[0] ?? []) {
        if (!q.trait) continue;
        const score = q.options.find(o => o.id === s4.answers[q.id]?.optionId)?.score;
        (byTrait[q.trait] ??= []).push(score == null ? NaN : q.reverse ? 6 - score : score);
      }
      for (const [trait, values] of Object.entries(byTrait)) traitRows[trait].push(values);
    }
    rows.push({
      pid: p, demonstration: student.prototypeSession === true,
      ageBand: ageBand(student.registration?.age), gender: student.registration?.gender ?? null,
      degree: student.registration?.degree ?? null, currentStatus: student.registration?.currentStatus ?? null,
      stage2: s2 ? { set: s2.setId, completed: s2.status === "submitted",
        answered: s2.order.filter(id => (s2.responses[id] ?? blankResponse()).answer.trim()).length, questions: s2.order.length,
        seconds: s2.submittedAt ? Math.round((s2.submittedAt - s2.startedAt) / 1000) : null, testing: s2.showAnswers } : null,
      stage3: s3 ? { set: s3.setId, completed: Boolean(s3.submittedAt),
        answered: s3.order.filter(id => countWords(s3.responses[id]?.text ?? "")).length, questions: s3.order.length,
        seconds: s3.submittedAt ? Math.round((s3.submittedAt - s3.startedAt) / 1000) : null,
        evaluated: s3.evaluation?.status === "evaluated", testing: s3.showAnswers } : null,
      stage4: s4 ? { completed: Boolean(s4.submittedAt), answered: Object.keys(s4.answers).length, questions: stage4Count(s4),
        sectionSeconds: s4.timing.map(t => Math.round((t.endedAt - t.startedAt) / 1000)), bankVersion: s4.bankVersion ?? null } : null,
      parameters: report ? Object.fromEntries([...report.parameters, report.overallPersonality].map(x => [x.id, x.score ? Number(x.score.display) : null])) : null,
      categories: report ? Object.fromEntries(report.categories.map(c => [c.name, c.score ? Number(c.score.display) : null])) : null,
      combined: report?.combined ? Number(report.combined.display) : null,
      status: report?.classification.status ?? null,
      indicativeQuadrant: report?.classification.indicativeQuadrant ?? null,
      boundary: report?.classification.boundary ?? null,
      confidence: report ? { score: report.confidence.score, band: report.confidence.band } : null,
      traits: report ? Object.fromEntries(report.traits.map(t => [t.code, t.mean ? Number(t.mean.display) : null])) : null,
    });
  }

  // ---- summaries
  const completion = (key: "stage2" | "stage3" | "stage4") => {
    const started = rows.filter(r => r[key]);
    return { started: started.length, completed: started.filter(r => (r[key] as { completed: boolean }).completed).length };
  };
  const bySet = (["A", "B", "C"] as const).map(set => {
    const items = stage2Items.filter(i => i.set === set);
    const people = new Set(items.map(i => i.pid)).size;
    return { set, students: people, unansweredRate: round(items.length ? items.filter(i => i.status === "unanswered").length / items.length : null),
      correctRate: round(items.length ? items.filter(i => i.status === "correct").length / items.length : null),
      stage3Students: rows.filter(r => (r.stage3 as { set?: string } | null)?.set === set).length };
  });
  const itemIds = [...new Set(stage2Items.map(i => i.itemId as string))].sort();
  const itemDifficulty = itemIds.map(itemId => {
    const list = stage2Items.filter(i => i.itemId === itemId);
    return { itemId, set: list[0].set, category: list[0].category, difficulty: list[0].difficulty, n: list.length,
      pCorrect: round(list.filter(i => i.status === "correct").length / list.length),
      unansweredRate: round(list.filter(i => i.status === "unanswered").length / list.length) };
  });
  const parameterIds = [...new Set(rows.flatMap(r => Object.keys((r.parameters as Record<string, number | null>) ?? {})))].sort();
  const categoryNames = [...new Set(rows.flatMap(r => Object.keys((r.categories as Record<string, number | null>) ?? {})))];
  const numbers = (pick: (r: Record<string, unknown>) => number | null | undefined) =>
    rows.map(pick).filter((v): v is number => typeof v === "number");
  const statusCounts: Record<string, number> = {};
  for (const r of rows) if (r.status) statusCounts[r.status as string] = (statusCounts[r.status as string] ?? 0) + 1;
  const revisions = stage3Marks.filter(m => (m.revisions as number) > 0).length;
  return {
    meta: {
      generatedAt: Date.now(), cohort, configVersion: cfg?.meta.configVersion ?? null,
      pseudonymisation: "Students are identified by a one-way pseudonym. Names, roll numbers, contact details, dates of birth and written answers are excluded.",
      cautions: [
        "Descriptive pilot data only. Nothing here validates the assessment, the customised IPIP–HEXACO selection or the classification thresholds.",
        "Weights are not changed automatically from these data.",
        "Stage 2 does not record time per question; Stage 4 records active time per question.",
        "Records marked demonstration or testing should be excluded from validation analyses.",
      ],
    },
    summary: {
      students: rows.length,
      completion: { stage2: completion("stage2"), stage3: completion("stage3"), stage4: completion("stage4") },
      sets: bySet,
      stage2ItemDifficulty: itemDifficulty,
      stage4UnansweredRate: round(stage4Items.length ? stage4Items.filter(i => !i.answered).length / stage4Items.length : null),
      stage4MedianActiveMs: distribution(stage4Items.map(i => i.activeMs).filter((v): v is number => typeof v === "number")).median,
      traitReliability: Object.fromEntries(Object.entries(traitRows).map(([trait, values]) => [trait, cronbach(values)])),
      parameters: Object.fromEntries(parameterIds.map(id => [id, distribution(numbers(r => (r.parameters as Record<string, number | null> | null)?.[id]))])),
      categories: Object.fromEntries(categoryNames.map(name => [name, distribution(numbers(r => (r.categories as Record<string, number | null> | null)?.[name]))])),
      combined: distribution(numbers(r => r.combined as number | null)),
      classification: statusCounts,
      boundaryCases: rows.filter(r => r.boundary).length,
      confidence: distribution(numbers(r => (r.confidence as { score: number | null } | null)?.score)),
      stage3Evaluation: {
        markedCases: stage3Marks.length,
        evaluators: new Set(stage3Marks.map(m => m.evaluatorKey).filter(Boolean)).size,
        revisedCases: revisions,
        note: "Inter-rater agreement needs double-marked scripts; only revisions by the same or another evaluator are recorded here.",
      },
    },
    students: rows,
    stage2Items,
    stage3Marks,
    stage4Items,
  };
}
