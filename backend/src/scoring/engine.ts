/** Unified competency engine (Revision 3). Pure functions; every value is an exact rational. */
import type { ClassificationStatus, Quadrant } from "@bfsi/validation";
import type { ScoringConfig } from "./config";
import { Q, ZERO, sum } from "./rational";

export const PARAMETERS = Array.from({ length: 20 }, (_, i) => "P" + String(i + 1).padStart(2, "0"));
const TEN = new Q(10n);
const normaliseOption = (value: string) =>
  value.startsWith("opt_") ? value : "opt_" + value.toLowerCase();

// ------------------------------------------------------------------ Stage 2
export interface Stage2Outcome {
  answered: boolean;
  /** Selected option ID for multiple-choice items. */
  optionId?: string;
  /** Whether a typed or memory answer matched its key. */
  correct: boolean;
}
export interface Stage2Scores {
  parameters: Record<string, Q | null>;
  overallPersonality: Q | null;
  workingMemory: Q | null;
  answered: number;
  items: number;
}
export function stage2Scores(cfg: ScoringConfig, setId: string, outcomes: Record<string, Stage2Outcome>): Stage2Scores {
  const numerator: Record<string, Q> = {}, denominator: Record<string, Q> = {}, answeredMax: Record<string, Q> = {};
  let overlayNum = ZERO, overlayDen = ZERO, overlayTotal = ZERO, answered = 0, items = 0;
  for (const [id, item] of Object.entries(cfg.stage2.items)) {
    if (item.set !== setId) continue;
    items++;
    const outcome = outcomes[id] ?? { answered: false, correct: false };
    if (outcome.answered) answered++;
    const marks = new Q(BigInt(item.marks));
    let credit: Record<string, Q> | null;
    let cognitive = true;
    if (item.kind === "typed") {
      credit = Object.fromEntries(Object.keys(item.weights).map(p => [p, outcome.correct ? new Q(1n) : ZERO]));
    } else {
      cognitive = item.cognitive ?? false;
      if (!outcome.answered || !outcome.optionId) credit = null;
      else {
        const option = item.options![normaliseOption(outcome.optionId)];
        if (!option) throw new Error(`Unknown option ${outcome.optionId} for ${id}.`);
        credit = Object.fromEntries(Object.entries(option.credit).map(([p, c]) => [p, Q.of(c)]));
      }
    }
    for (const [p, w] of Object.entries(item.weights)) {
      const max = marks.mul(w);
      denominator[p] = (denominator[p] ?? ZERO).add(max);
      if (credit === null && !cognitive) continue; // behavioural blank: excluded
      answeredMax[p] = (answeredMax[p] ?? ZERO).add(max);
      numerator[p] = (numerator[p] ?? ZERO).add(credit ? max.mul(credit[p] ?? ZERO) : ZERO);
    }
    if (item.p04Overlay) {
      overlayTotal = overlayTotal.add(marks);
      if (credit) {
        const average = sum(Object.entries(item.weights).map(([p, w]) => Q.of(w).mul(credit![p] ?? ZERO)));
        overlayNum = overlayNum.add(marks.mul(average));
        overlayDen = overlayDen.add(marks);
      }
    }
  }
  const coverage = Q.of(cfg.stage2.behaviouralCoverageMin);
  const parameters: Record<string, Q | null> = {};
  for (const p of Object.keys(denominator)) {
    const covered = answeredMax[p] ?? ZERO;
    parameters[p] = covered.isZero() || covered.lt(coverage.mul(denominator[p])) ? null : TEN.mul(numerator[p]).div(covered);
  }
  const overlayCoverage = Q.of(cfg.stage2.p04Overlay.coverageMin);
  const overallPersonality = overlayDen.isZero() || overlayDen.lt(overlayCoverage.mul(overlayTotal))
    ? null : TEN.mul(overlayNum).div(overlayDen);
  const workingMemory = parameters.WM ?? null;
  delete parameters.WM;
  return { parameters, overallPersonality, workingMemory, answered, items };
}

// ------------------------------------------------------------------ Stage 3
export interface Stage3Line {
  questionId: string;
  /** null when the case was left blank (no approach to select). */
  approachIndex: number | null;
  levels: number[] | null;
}
export interface Stage3CaseResult {
  questionId: string;
  raw: Q;
  ceiling: Q;
  criterionMarks: Q[];
  marks: Q;
}
export function stage3Case(cfg: ScoringConfig, line: Stage3Line): Stage3CaseResult {
  const c = cfg.stage3.cases[line.questionId];
  if (!c) throw new Error(`Unknown Stage 3 case ${line.questionId}.`);
  if (line.levels === null || line.approachIndex === null)
    return { questionId: line.questionId, raw: ZERO, ceiling: ZERO, criterionMarks: c.criteria.map(() => ZERO), marks: ZERO };
  if (line.levels.length !== 5 || line.levels.some(l => !Number.isInteger(l) || l < 0 || l > 4))
    throw new Error("Each case needs five criterion levels from 0 to 4.");
  const approach = c.approaches.find(a => a.index === line.approachIndex);
  if (!approach) throw new Error(`Unknown approach for case ${line.questionId}.`);
  const tier = cfg.stage3.tiers[approach.tier];
  if (!tier) throw new Error(`Unknown tier ${approach.tier}.`);
  let criterionMarks = c.criteria.map((cr, i) => new Q(BigInt(line.levels![i]), 4n).mul(cr.maxMarks));
  const raw = sum(criterionMarks);
  const ceiling = Q.of(tier.fraction).mul(c.marks);
  if (raw.gt(ceiling)) criterionMarks = criterionMarks.map(m => m.mul(ceiling).div(raw));
  return { questionId: line.questionId, raw, ceiling, criterionMarks, marks: sum(criterionMarks) };
}
export interface Stage3Scores {
  P11: Q;
  P12: Q;
  score10: Q;
  marks: Q;
  cases: Stage3CaseResult[];
}
export function stage3Scores(cfg: ScoringConfig, lines: Stage3Line[]): Stage3Scores {
  const cases = lines.map(line => stage3Case(cfg, line));
  let p11 = ZERO, p12 = ZERO;
  for (const result of cases) {
    const criteria = cfg.stage3.cases[result.questionId].criteria;
    result.criterionMarks.forEach((m, i) => {
      if (criteria[i].parameter === "P12") p12 = p12.add(m);
      else p11 = p11.add(m);
    });
  }
  const marks = sum(cases.map(c => c.marks));
  return {
    P11: TEN.mul(p11).div(cfg.stage3.parameterMaxima.P11),
    P12: TEN.mul(p12).div(cfg.stage3.parameterMaxima.P12),
    score10: marks.div(150),
    marks,
    cases,
  };
}

// ------------------------------------------------------------------ Stage 4
export interface TraitScore { code: string; name: string; mean: Q | null; score10: Q | null; answered: number; questions: number; descriptiveOnly: boolean }
export interface GroupScore { name: string; parameter: string; section: "C" | "D"; score10: Q | null; answered: number; questions: number }
export interface Stage4Scores {
  traits: TraitScore[];
  groups: GroupScore[];
  components: Record<string, Q | null>;
  redFlags: number;
}
/** `answers` maps item ID → option ID ("1"–"5" for Sections A/B, "A"–"D" for Sections C/D). Returns null for a superseded bank. */
export function stage4Scores(cfg: ScoringConfig, bankVersion: string, answers: Record<string, string | undefined>): Stage4Scores | null {
  if (bankVersion !== cfg.stage4.bankVersion) return null;
  const s4 = cfg.stage4;
  const traits: TraitScore[] = Object.entries(s4.traitCodes).map(([code, name]) => {
    const items = s4.items.A.filter(q => q.trait === code);
    const values = items.flatMap(q => {
      const response = Number(answers[q.id]);
      if (!Number.isInteger(response) || response < 1 || response > 5) return [];
      return [new Q(BigInt(q.reverse ? 6 - response : response))];
    });
    const mean = values.length >= s4.traitScale.minAnswered ? sum(values).div(values.length) : null;
    return { code, name, mean, score10: mean && mean.sub(1).mul("5/2"), answered: values.length, questions: items.length,
      descriptiveOnly: s4.descriptiveOnlyTraits.includes(code) };
  });
  const itemFraction = (id: string): Q | null | undefined => {
    const c = s4.items.C.find(q => q.id === id);
    if (c) { const r = answers[id] === undefined ? undefined : c.ratings[answers[id]!]; return r === undefined ? null : new Q(BigInt(r), 3n); }
    const d = s4.items.D.find(q => q.id === id);
    if (d) { const r = answers[id] === undefined ? undefined : d.ratings[answers[id]!]; return r === undefined ? null : new Q(BigInt(r - 1), 3n); }
    return undefined;
  };
  const groupScore = (ids: string[]) => {
    const values = ids.map(id => {
      const v = itemFraction(id);
      if (v === undefined) throw new Error(`Unknown Stage 4 item ${id}.`);
      return v;
    }).filter((v): v is Q => v !== null);
    return { answered: values.length, score10: values.length >= Math.ceil(ids.length / 2) && values.length ? TEN.mul(sum(values)).div(values.length) : null };
  };
  const groups: GroupScore[] = [];
  const sections = [
    ["C", s4.items.C.map(q => ({ id: q.id, parameter: q.parameter, name: q.competency }))],
    ["D", s4.items.D.map(q => ({ id: q.id, parameter: q.parameter, name: q.dimension }))],
  ] as const;
  for (const [section, list] of sections) {
    const names = [...new Set(list.map(q => q.name))];
    for (const name of names) {
      const members = list.filter(q => q.name === name);
      const g = groupScore(members.map(q => q.id));
      groups.push({ name, parameter: members[0].parameter, section, score10: g.score10, answered: g.answered, questions: members.length });
    }
  }
  const components: Record<string, Q | null> = {};
  for (const [p, sources] of Object.entries(s4.components)) {
    let total: Q | null = ZERO;
    for (const source of sources) {
      const value = source.trait ? traits.find(t => t.code === source.trait)?.score10 ?? null
        : groupScore(source.items ?? []).score10;
      total = value === null || total === null ? null : total.add(value.mul(source.weight));
    }
    components[p] = total;
  }
  const flagged = s4.items.C.filter(q => ["Ethics & Integrity", "Compliance & Risk"].includes(q.competency));
  const redFlags = flagged.filter(q => answers[q.id] !== undefined && q.ratings[answers[q.id]!] === 0).length;
  return { traits, groups, components, redFlags };
}

// ------------------------------------------------------------------ Combination and classification
export interface ParameterScore {
  id: string;
  score: Q | null;
  components: { stage: "S2" | "S3" | "S4"; weight: number; score: Q | null }[];
  missing: string[];
}
export interface Combined {
  parameters: ParameterScore[];
  categories: { name: string; score: Q | null; weights: Record<string, number> }[];
  combined: Q | null;
  insufficient: string[];
}
export function combine(cfg: ScoringConfig, s2: Stage2Scores | null, s3: Stage3Scores | null, s4: Stage4Scores | null): Combined {
  const stageValue = (stage: "S2" | "S3" | "S4", p: string): Q | null => {
    if (stage === "S2") return p === "P04" ? s2?.overallPersonality ?? null : s2?.parameters[p] ?? null;
    if (stage === "S3") return p === "P11" ? s3?.P11 ?? null : p === "P12" ? s3?.P12 ?? null : null;
    return s4?.components[p] ?? null;
  };
  const parameters = PARAMETERS.map(id => {
    const w = cfg.stageWeights.revision3[id];
    const components = (["S2", "S3", "S4"] as const).filter(s => w[s] > 0).map(stage => ({ stage, weight: w[stage], score: stageValue(stage, id) }));
    const available = components.filter(c => c.score !== null);
    const availableWeight = available.reduce((t, c) => t + c.weight, 0);
    const score = availableWeight >= cfg.stageWeights.minimumAvailableStageWeightPct && availableWeight > 0
      ? sum(available.map(c => c.score!.mul(c.weight))).div(availableWeight) : null;
    return { id, score, components, missing: components.filter(c => c.score === null).map(c => c.stage) };
  });
  const byId = Object.fromEntries(parameters.map(p => [p.id, p]));
  const insufficient: string[] = [];
  const categories = Object.entries(cfg.categories.formulas).map(([name, weights]) => {
    const available = Object.entries(weights).filter(([p]) => byId[p].score !== null);
    const availableWeight = available.reduce((t, [, w]) => t + w, 0);
    for (const p of Object.keys(weights))
      if (byId[p].missing.length) insufficient.push(`${name}: ${cfg.parameters[p].name} is missing ${byId[p].missing.map(s => "Stage " + s[1]).join(" and ")} evidence.`);
    const score = availableWeight >= cfg.categories.minimumAvailableWeightPct
      ? sum(available.map(([p, w]) => byId[p].score!.mul(w))).div(availableWeight) : null;
    if (score === null) insufficient.push(`${name} cannot be scored: less than ${cfg.categories.minimumAvailableWeightPct}% of its weight has evidence.`);
    return { name, score, weights };
  });
  const combined = categories.every(c => c.score !== null) ? sum(categories.map(c => c.score!)) : null;
  return { parameters, categories, combined, insufficient: [...new Set(insufficient)] };
}

export function quadrant(cfg: ScoringConfig, scores: Q[]): Quadrant {
  const t = cfg.classification.thresholds;
  const total = sum(scores);
  if (scores.every(s => s.gte(t.mustWant))) return "PLUS_PLUS";
  if (total.lt(t.total)) return "MINUS_MINUS";
  if (scores.filter(s => s.gte(t.keep)).length >= t.keepCount) return "PLUS_MINUS";
  return "MINUS_PLUS";
}

export function boundary(cfg: ScoringConfig, scores: Q[], names: string[]): string[] {
  const b = cfg.classification.boundary, t = cfg.classification.thresholds;
  const reasons: string[] = [];
  const total = sum(scores);
  if (total.sub(t.total).abs().lte(b.totalBand))
    reasons.push(`Combined score is within ${Q.of(b.totalBand).truncate(2)} of ${Q.of(t.total).truncate(2)}.`);
  const current = quadrant(cfg, scores);
  const epsilon = new Q(1n, 1_000_000n);
  scores.forEach((value, i) => {
    for (const line of [Q.of(t.keep), Q.of(t.mustWant)]) {
      if (value.sub(line).abs().gt(b.categoryBand)) continue;
      const moved = [...scores];
      moved[i] = value.lt(line) ? line : line.sub(epsilon);
      if (quadrant(cfg, moved) !== current)
        reasons.push(`${names[i]} is within ${Q.of(b.categoryBand).truncate(2)} of ${line.truncate(2)}; crossing it would change the quadrant.`);
    }
  });
  return reasons;
}

export interface Classification {
  status: ClassificationStatus;
  indicativeQuadrant: Quadrant | null;
  boundaryReasons: string[];
  reasons: string[];
}
export function classify(cfg: ScoringConfig, combined: Combined, confidenceScore: number | null, extraInsufficient: string[] = []): Classification {
  const scores = combined.categories.map(c => c.score);
  const complete = scores.every((s): s is Q => s !== null);
  const indicativeQuadrant = complete ? quadrant(cfg, scores) : null;
  const boundaryReasons = complete ? boundary(cfg, scores, combined.categories.map(c => c.name)) : [];
  // The quadrant is decided by the five category scores alone. Response confidence and evidence coverage are not used.
  void confidenceScore;
  // An attempt on a superseded or synthetic question bank cannot be scored at all, so it is never classified.
  if (extraInsufficient.length)
    return { status: "NOT_CLASSIFIED_INSUFFICIENT", indicativeQuadrant, boundaryReasons, reasons: extraInsufficient };
  if (!complete)
    return { status: "NOT_CLASSIFIED_INSUFFICIENT", indicativeQuadrant, boundaryReasons,
      reasons: ["Not every category could be scored because too many questions were left unanswered."] };
  return { status: indicativeQuadrant!, indicativeQuadrant, boundaryReasons, reasons: [] };
}
