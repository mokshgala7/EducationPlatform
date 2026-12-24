import mongoose from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import { type SetId, type Memory } from "@bfsi/validation";
import { Student } from "../student";
import { checkCode, claimCode, type AccessCode, deviceHashOf } from "../access/codes";
import { existsSync, readFileSync } from "node:fs";
import { scoringConfig } from "../scoring/config";
import { resolve } from "node:path";
import {
  bankVersion,
  bankVersions,
  duration,
  optionId,
  itemResults,
  sequence,
  shuffle,
  types,
  validateBank,
  type Attempt,
  type Question,
} from "./domain";
export class ExamError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
interface Stimulus {
  _id: string;
  type: Memory;
  value: string;
  cycle: number;
  active: boolean;
  status: "available" | "reserved" | "used";
  attemptId?: string;
  assignedAt?: number;
  exposedAt?: number;
  usageCount: number;
}
interface Cohort {
  _id: string;
  /** Legacy selection fields kept only on historical cohort records. */
  mode?: string;
  limit?: number;
  status: "open" | "closing" | "closed";
  starts: number;
  openedAt: number;
  closedAt?: number;
  rankingFinalised?: boolean;
  college: string;
}
interface StoredQuestion extends Question {
  _id: string;
  version: string;
}
const db = () => mongoose.connection.db!;
export const attempts = () => db().collection<Attempt>("assessmentAttempts");
export const questions = () =>
  db().collection<StoredQuestion>("assessmentQuestions");
export const stimuli = () => db().collection<Stimulus>("memoryStimuli");
export const cohorts = () => db().collection<Cohort>("assessmentCohorts");
export const cohortId = () =>
  process.env.ASSESSMENT_COHORT || "bfsi-college-demo-1";
export async function initStorage() {
  await Promise.all([
    attempts().createIndex({ studentId: 1, cohort: 1 }, { unique: true }),
    attempts().createIndex({ status: 1, expiresAt: 1 }),
    stimuli().createIndex({ type: 1, value: 1 }, { unique: true }),
    questions().createIndex({ version: 1, setId: 1 }),
  ]);
}
export const bankFor = (version: string, setId: string) =>
  questions().find({ version, setId }).toArray();
const words =
  `basket candle button garden window pocket pencil kettle ribbon bottle carpet cotton ladder mirror pillow rabbit rocket saddle silver ticket walnut winter yellow anchor barrel beacon beaver beetle bonnet border branch bridge bubble bucket butter camera canyon castle celery cereal cherry circle clover coffee collar column copper corner cradle crayon cricket curtain cushion donkey drawer fabric falcon family farmer feather fiddle finger flower folder forest fossil funnel gallon garlic garlic ginger gloves golden gravel guitar hammer handle harbor helmet hollow honeydew jacket jersey jungle kernel kitten ladder lantern lizard lumber magnet marble marker meadow melon mitten monkey mosaic muffin napkin needle nickel noodle orange orchid paddle parrot pastel pebble pepper picnic pillar planet plumage pocket pollen poster potato powder puzzle radish raisin record rescue ripple ripple ribbon roller rubber saddle salmon sandal saucer school screen season shadow shelter shovel shrimp signal sketch sleeve socket spiral sponge spring square stable staple statue stitch stream stripe summer sunset tablet tailor teapot temple tennis thread timber tomato travel tunnel turtle valley velvet vessel violin violet wallet walnut washer wicker willow window winter wooden wrench yogurt zipper`.split(
    /\s+/,
  );
export async function seed() {
  await initStorage();
  // Every bank version is kept so earlier attempts stay linked to the questions they were shown.
  for (const [version, { file }] of Object.entries(bankVersions)) {
    const path = resolve(__dirname, "../../private", file);
    if (version !== bankVersion && !existsSync(path)) continue;
    const bank: Question[] = JSON.parse(readFileSync(path, "utf8"));
    validateBank(bank);
    checkScoringKeys(version, bank);
    await questions().bulkWrite(
      bank.map((q) => ({
        updateOne: {
          filter: { _id: version + ":" + q.id },
          update: { $setOnInsert: { ...q, version } },
          upsert: true,
        },
      })),
    );
  }
  // Inserted once; afterwards administrators may edit wording and answer keys from the admin portal,
  // so the stored questions are the source of truth. Their structure is still checked.
  const stored = await questions().find({ version: bankVersion }).toArray();
  validateBank(stored);
  const numbers = new Set<string>();
  let i = 0;
  while (numbers.size < 100) {
    const n = String(
      100000 +
        (createHash("sha256")
          .update("recall-v1-" + i++)
          .digest()
          .readUInt32BE() %
          900000),
    );
    if (
      new Set(n).size === 6 &&
      !/(012|123|234|345|456|567|678|789|987|876|765|654|543|432|321|210)/.test(
        n,
      )
    )
      numbers.add(n);
  }
  const list = [
    ...new Set(words.filter((w) => w.length === 6 || w.length === 7)),
  ].slice(0, 100);
  if (list.length !== 100) throw Error("Word pool incomplete");
  for (const [type, pool] of [
    ["number", [...numbers]],
    ["word", list],
  ] as const)
    await stimuli().bulkWrite(
      pool.map((value) => ({
        updateOne: {
          filter: { _id: type + "-" + value },
          update: {
            $setOnInsert: {
              type,
              value,
              status: "available",
              cycle: 1,
              active: true,
              usageCount: 0,
            },
          },
          upsert: true,
        },
      })),
    );
  await cohorts().updateOne(
    { _id: cohortId() },
    {
      $setOnInsert: {
        status: "open",
        starts: 0,
        openedAt: Date.now(),
        college: "BeyondSure",
      },
    },
    { upsert: true },
  );
}
/**
 * A bank version scored with another version's item ratings must keep every correct option where the
 * scoring configuration rates it, or scores would silently be wrong. Checked whenever the configuration is present.
 */
export function checkScoringKeys(version: string, bank: Question[]) {
  const cfg = scoringConfig();
  if (!cfg || bankVersions[version]?.scoredAs !== cfg.stage2.bankVersion) return;
  for (const q of bank) {
    const item = cfg.stage2.items[q.id];
    if (!item || item.set !== q.setId || item.category !== q.category || item.difficulty !== q.difficulty || item.marks !== q.marks || item.kind !== q.kind)
      throw Error(`Stage 2 ${version} question ${q.id} does not match its scoring configuration.`);
    if (q.kind === "mcq" && item.options?.[optionId(q.correct)]?.role !== "KEY" && item.cognitive)
      throw Error(`Stage 2 ${version} question ${q.id}: the correct option is not the one the scoring configuration rates as correct.`);
  }
}
export interface StartOptions {
  /** A checked Stage 2 access code; its question set is used. Required unless a tester chooses a set directly. */
  code?: AccessCode;
  deviceToken?: string;
  /** Testers (server-controlled testing mode) see answers and may choose a set without a code. */
  tester?: boolean;
  /** An administrator-approved retry: a different set, and the same attempt ID so later stages stay linked. */
  retry?: { setId: SetId; attemptId: string };
}
export async function startAttempt(studentId: string, chosen: SetId | undefined, options: StartOptions = {}) {
  const cohort = cohortId(),
    query = { studentId, cohort };
  // Refreshing or reconnecting resumes the existing attempt and never consumes another code use.
  const prior = await attempts().findOne(query);
  if (prior) return prior;
  const setId = options.retry?.setId ?? options.code?.setId ?? (options.tester ? chosen : undefined);
  if (!setId) throw new ExamError(422, "Enter your assessment code.");
  const qs = await bankFor(bankVersion, setId);
  if (qs.length !== 50)
    throw new ExamError(503, "The assessment bank has not been prepared.");
  const id = options.retry?.attemptId ?? randomUUID();
  // Cheap checks first, so a closed window or a bad code never reserves memory items.
  if (!(await cohorts().findOne({ _id: cohort, status: "open" }, { projection: { _id: 1 } })))
    throw new ExamError(409, "This assessment window is closed or has not been prepared.");
  if (options.code && !options.retry) await checkCode(2, options.code._id);
  // Memory items are reserved before the transaction with single-document updates. Inside one transaction, many
  // students starting together would write the same few items and shared records, conflict and retry one by one.
  const reserved = await reserveMemory(id);
  let created = false;
  try {
    await mongoose.connection.transaction(async (session) => {
      created = false;
      if (await attempts().findOne(query, { session })) return;
      if (options.code && !options.retry) {
        const code = await checkCode(2, options.code._id, session);
        await claimCode(code, studentId, options.deviceToken, id, session);
      }
      if (!(await cohorts().findOne({ _id: cohort, status: "open" }, { session, projection: { _id: 1 } })))
        throw new ExamError(
          409,
          "This assessment window is closed or has not been prepared.",
        );
      const memory = reserved.memory;
      const startedAt = Date.now();
      const a: Attempt = {
        _id: id,
        ...query,
        setId,
        bankVersion,
        startedAt,
        expiresAt: startedAt + duration,
        showAnswers: options.tester === true,
        ...(options.code ? { accessCode: options.code._id } : {}),
        ...(deviceHashOf(options.deviceToken) ? { deviceHash: deviceHashOf(options.deviceToken) } : {}),
        status: "in_progress",
        order: sequence(qs),
        options: Object.fromEntries(
          qs.map((q) => [q.id, shuffle(Object.keys(q.options).map(optionId))]),
        ),
        responses: {},
        index: 0,
        revision: 0,
        memory,
      };
      await attempts().insertOne(a, { session });
      await Student.updateOne(
        { _id: studentId },
        {
          $set: {
            "screening.stage2": { attemptId: id, status: "in_progress" },
          },
        },
        { session },
      );
      created = true;
    });
  } catch (error) {
    await reserved.release();
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  if (!created) await reserved.release();
  else await cohorts().updateOne({ _id: cohort }, { $inc: { starts: 1 } }).catch(() => undefined); // statistics only
  const a = await attempts().findOne(query);
  if (!a) throw new ExamError(409, "Could not start the attempt. Retry.");
  return a;
}

/**
 * Reserves one memory item of each type for a new attempt. Each reservation is one atomic update on a randomly
 * sampled available item; if another start takes the same item first, another is sampled. release() returns the
 * items when the attempt is not created (an error, or a concurrent start by the same student won).
 */
async function reserveMemory(attemptId: string) {
  const memory = {} as Attempt["memory"];
  const taken: string[] = [];
  const release = async () => {
    if (!taken.length) return;
    await stimuli().updateMany(
      { _id: { $in: taken }, attemptId, status: "reserved" },
      { $set: { status: "available" }, $unset: { attemptId: "", assignedAt: "" }, $inc: { usageCount: -1 } },
    );
    taken.length = 0;
  };
  try {
    for (const type of types) {
      let choice: Stimulus | null = null;
      for (let tries = 0; !choice && tries < 30; tries++) {
        const [pick] = await stimuli()
          .aggregate<Stimulus>([{ $match: { type, active: true, status: "available" } }, { $sample: { size: 1 } }])
          .toArray();
        if (!pick) {
          if (process.env.MEMORY_POOL_EXHAUSTION !== "new_cycle") break;
          // Start a new cycle only if nothing is available; concurrent starts may both do this, which is harmless.
          await stimuli().updateMany(
            { type, active: true, status: { $ne: "available" } },
            { $inc: { cycle: 1 }, $set: { status: "available" }, $unset: { attemptId: "", assignedAt: "", exposedAt: "" } },
          );
          if (tries > 3) break;
          continue;
        }
        choice = await stimuli().findOneAndUpdate(
          { _id: pick._id, status: "available" },
          { $set: { status: "reserved", attemptId, assignedAt: Date.now() }, $inc: { usageCount: 1 } },
          { returnDocument: "after" },
        );
      }
      if (!choice)
        throw new ExamError(
          503,
          "Memory materials are exhausted. No attempt or timer has started. Please contact the administrator.",
        );
      taken.push(choice._id);
      memory[type] = { stimulusId: choice._id, cycle: choice.cycle, value: choice.value, visits: [] };
    }
  } catch (error) {
    await release();
    throw error;
  }
  return { memory, release };
}
export async function finalise(a: Attempt, manual = false) {
  if (a.status === "submitted" || (!manual && a.expiresAt > Date.now()))
    return a;
  const qs = await bankFor(a.bankVersion, a.setId);
  await mongoose.connection.transaction(async (session) => {
    const current = await attempts().findOne({ _id: a._id }, { session });
    if (!current || current.status === "submitted") return;
    const result = itemResults(current, qs);
    const update = {
      status: "submitted" as const,
      submittedAt: Math.min(current.expiresAt, Date.now()),
      result,
    };
    await attempts().updateOne(
      { _id: a._id, status: "in_progress" },
      { $set: update, $inc: { revision: 1 } },
      { session },
    );
    // Every student continues to Stage 3; there is no intermediate qualification or elimination.
    await Student.updateOne(
      { _id: a.studentId, "screening.stage2.attemptId": a._id },
      {
        $set: {
          currentStage: 3,
          "screening.stage2": { attemptId: a._id, status: "submitted", canProceedToStage3: true },
        },
      },
      { session },
    );
  });
  return (await attempts().findOne({ _id: a._id }))!;
}
export async function sweep() {
  for await (const a of attempts().find({
    status: "in_progress",
    expiresAt: { $lte: Date.now() },
  }))
    await finalise(a);
}
/** Closes the cohort to new attempts. Ranking and qualification were removed in Revision 3. */
export async function closeCohort() {
  const id = cohortId();
  await cohorts().updateOne(
    { _id: id, status: "open" },
    { $set: { status: "closing" } },
  );
  await sweep();
  if (await attempts().countDocuments({ cohort: id, status: "in_progress" }))
    throw Error(
      "Admissions closed. Run close again after all active timers expire.",
    );
  await cohorts().updateOne(
    { _id: id, status: { $ne: "closed" } },
    { $set: { status: "closed", closedAt: Date.now() } },
  );
}
