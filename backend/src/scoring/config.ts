import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

/** Server-side scoring configuration (answer keys and option ratings). Never serve it to the client. */
const fraction = z.string().regex(/^\d+(?:\.\d+)?(?:\/\d+)?$/);
const stage2Item = z.object({
  set: z.enum(["A", "B", "C"]),
  slot: z.number().int(),
  category: z.string(),
  difficulty: z.string(),
  marks: z.number().int().positive(),
  kind: z.enum(["mcq", "typed"]),
  weights: z.record(fraction),
  p04Overlay: z.boolean(),
  cognitive: z.boolean().optional(),
  typed: z.object({ answer: z.string().optional(), answerSource: z.string().optional() }).passthrough().optional(),
  options: z.record(z.object({ role: z.string(), credit: z.record(fraction), zeroFloor: z.boolean() })).optional(),
});
const component = z.object({
  weight: fraction,
  trait: z.string().optional(),
  items: z.array(z.string()).optional(),
});
const schema = z.object({
  meta: z.object({ configVersion: z.string() }).passthrough(),
  parameters: z.record(z.object({
    name: z.string(), evidenceType: z.string(), status: z.string(), limitedEvidence: z.boolean(),
  }).passthrough()),
  stage2: z.object({
    bankVersion: z.string(),
    behaviouralCoverageMin: fraction,
    p04Overlay: z.object({ coverageMin: fraction }).passthrough(),
    zeroCreditRoles: z.array(z.string()),
    items: z.record(stage2Item),
  }).passthrough(),
  stage3: z.object({
    bankVersion: z.string(),
    tiers: z.record(z.object({ fraction, definition: z.string() })),
    parameterMaxima: z.object({ P12: z.number(), P11: z.number() }),
    cases: z.record(z.object({
      set: z.string(), difficulty: z.string(), marks: z.number().int(),
      criteria: z.array(z.object({
        index: z.number().int(), name: z.string(), weightPct: z.number().int(), parameter: z.enum(["P11", "P12"]), maxMarks: z.number(),
      })).length(5),
      approaches: z.array(z.object({ index: z.number().int(), approach: z.string(), tier: z.string(), ceiling: z.number(), bankMaximum: z.number() })).min(1),
    })),
  }).passthrough(),
  stage4: z.object({
    bankVersion: z.string(),
    traitCodes: z.record(z.string()),
    traitScale: z.object({ minAnswered: z.number().int() }).passthrough(),
    descriptiveOnlyTraits: z.array(z.string()),
    components: z.record(z.array(component).min(1)),
    items: z.object({
      A: z.array(z.object({ id: z.string(), trait: z.string(), facet: z.string(), reverse: z.boolean() })).length(60),
      B: z.array(z.object({ id: z.string(), type: z.string() }).passthrough()).length(8),
      C: z.array(z.object({ id: z.string(), competency: z.string(), parameter: z.string(), ratings: z.record(z.number().int()) })).length(15),
      D: z.array(z.object({ id: z.string(), dimension: z.string(), parameter: z.string(), ratings: z.record(z.number().int()) })).length(10),
    }),
  }).passthrough(),
  stageWeights: z.object({
    revision3: z.record(z.object({ S2: z.number().int(), S3: z.number().int(), S4: z.number().int() })),
    minimumAvailableStageWeightPct: z.number(),
  }).passthrough(),
  categories: z.object({ formulas: z.record(z.record(z.number().int())), minimumAvailableWeightPct: z.number() }).passthrough(),
  classification: z.object({
    thresholds: z.object({ total: fraction, mustWant: fraction, keep: fraction, keepCount: z.number().int() }),
    boundary: z.object({ totalBand: fraction, categoryBand: fraction }).passthrough(),
    disclaimer: z.string(),
  }).passthrough(),
});
export type ScoringConfig = z.infer<typeof schema>;

export function configPath() {
  return process.env.SCORING_CONFIG_PATH || resolve(__dirname, "../../private/scoring/bfsi-scoring-config-r3.json");
}
let cached: { path: string; config: ScoringConfig } | undefined;

/** Loads and validates the configuration. Returns null when the private file is absent. */
export function scoringConfig(): ScoringConfig | null {
  const path = configPath();
  if (cached?.path === path) return cached.config;
  if (!existsSync(path)) return null;
  const config = validate(schema.parse(JSON.parse(readFileSync(path, "utf8"))));
  cached = { path, config };
  return config;
}

function validate(config: ScoringConfig) {
  const weights = config.stageWeights.revision3;
  const ids = Array.from({ length: 20 }, (_, i) => "P" + String(i + 1).padStart(2, "0"));
  for (const id of ids) {
    const w = weights[id];
    if (!w || w.S2 + w.S3 + w.S4 !== 100) throw new Error(`Stage weights for ${id} must total 100.`);
    if (!config.parameters[id]) throw new Error(`Parameter ${id} is missing.`);
    if (w.S4 > 0 && !config.stage4.components[id]) throw new Error(`Stage 4 component for ${id} is missing.`);
  }
  for (const [name, formula] of Object.entries(config.categories.formulas))
    if (Object.values(formula).reduce((s, v) => s + v, 0) !== 100) throw new Error(`Category ${name} weights must total 100.`);
  if (Object.keys(config.categories.formulas).length !== 5) throw new Error("Exactly five categories are required.");
  for (const it of Object.values(config.stage2.items))
    if (it.kind === "mcq" && !it.options) throw new Error("Stage 2 option ratings are missing.");
  return config;
}
