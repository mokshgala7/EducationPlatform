import mongoose from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import { type SetId, type Qualification, type Memory } from "@bfsi/validation";
import { Student } from "../student";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  bankVersion,
  duration,
  optionId,
  initialQualification,
  ranks,
  score,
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
  mode: Qualification["mode"];
  limit: number;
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
  const bank: Question[] = JSON.parse(
    readFileSync(resolve(__dirname, "../../private/bank.json"), "utf8"),
  );
  validateBank(bank);
  await initStorage();
  await questions().bulkWrite(
    bank.map((q) => ({
      updateOne: {
        filter: { _id: bankVersion + ":" + q.id },
        update: { $setOnInsert: { ...q, version: bankVersion } },
        upsert: true,
      },
    })),
  );
  const stored = await questions().find({ version: bankVersion }).toArray();
  validateBank(stored);
  for (const q of bank) {
    const saved = stored.find((s) => s.id === q.id)!;
    for (const key of Object.keys(q) as (keyof Question)[])
      if (JSON.stringify(saved[key]) !== JSON.stringify(q[key]))
        throw Error("Existing bank content differs. Increment bank version.");
  }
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
  const mode = process.env.QUALIFICATION_MODE ?? "threshold",
    limit = Number(process.env.TOP_N_LIMIT ?? 200);
  if (
    !["threshold", "top_n"].includes(mode) ||
    !Number.isSafeInteger(limit) ||
    limit < 1
  )
    throw Error("Invalid cohort configuration");
  await cohorts().updateOne(
    { _id: cohortId() },
    {
      $setOnInsert: {
        mode: mode as Cohort["mode"],
        limit,
        status: "open",
        starts: 0,
        openedAt: Date.now(),
        college:
          "Shri Bhagubhai Mafatlal Polytechnic And College of Engineering",
      },
    },
    { upsert: true },
  );
}
export async function startAttempt(studentId: string, setId: SetId) {
  const cohort = cohortId(),
    query = { studentId, cohort };
  const prior = await attempts().findOne(query);
  if (prior) return prior;
  const qs = await bankFor(bankVersion, setId);
  if (qs.length !== 50)
    throw new ExamError(503, "The assessment bank has not been prepared.");
  const id = randomUUID();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await attempts().findOne(query, { session })) return;
      const campaign = await cohorts().findOneAndUpdate(
        { _id: cohort, status: "open" },
        { $inc: { starts: 1 } },
        { session },
      );
      if (!campaign)
        throw new ExamError(
          409,
          "This assessment window is closed or has not been prepared.",
        );
      const memory = {} as Attempt["memory"];
      for (const type of types) {
        let pool = await stimuli()
          .find({ type, active: true, status: "available" }, { session })
          .toArray();
        if (
          !pool.length &&
          process.env.MEMORY_POOL_EXHAUSTION === "new_cycle"
        ) {
          await stimuli().updateMany(
            { type, active: true },
            {
              $inc: { cycle: 1 },
              $set: { status: "available" },
              $unset: { attemptId: "", assignedAt: "", exposedAt: "" },
            },
            { session },
          );
          pool = await stimuli()
            .find({ type, active: true, status: "available" }, { session })
            .toArray();
        }
        const choice = shuffle(pool)[0];
        if (!choice)
          throw new ExamError(
            503,
            "Memory materials are exhausted. No attempt or timer has started. Please contact the administrator.",
          );
        await stimuli().updateOne(
          { _id: choice._id, status: "available" },
          {
            $set: { status: "reserved", attemptId: id, assignedAt: Date.now() },
            $inc: { usageCount: 1 },
          },
          { session },
        );
        memory[type] = {
          stimulusId: choice._id,
          cycle: choice.cycle,
          value: choice.value,
          visits: [],
        };
      }
      const startedAt = Date.now();
      const a: Attempt = {
        _id: id,
        ...query,
        setId,
        bankVersion,
        startedAt,
        expiresAt: startedAt + duration,
        showAnswers: process.env.SHOW_PROTOTYPE_ANSWERS !== "false",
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
    });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
  const a = await attempts().findOne(query);
  if (!a) throw new ExamError(409, "Could not start the attempt. Retry.");
  return a;
}
export async function finalise(a: Attempt, manual = false) {
  if (a.status === "submitted" || (!manual && a.expiresAt > Date.now()))
    return a;
  const qs = await bankFor(a.bankVersion, a.setId);
  await mongoose.connection.transaction(async (session) => {
    const current = await attempts().findOne({ _id: a._id }, { session });
    if (!current || current.status === "submitted") return;
    const campaign = await cohorts().findOne(
      { _id: current.cohort },
      { session },
    );
    if (!campaign) throw Error("Cohort missing");
    const result = score(current, qs),
      qualification = initialQualification(
        campaign.mode,
        campaign.limit,
        result.total,
      );
    if (campaign.mode === "threshold") qualification.finalisedAt = Date.now();
    const update = {
      status: "submitted" as const,
      submittedAt: Math.min(current.expiresAt, Date.now()),
      result,
      qualification,
    };
    await attempts().updateOne(
      { _id: a._id, status: "in_progress" },
      { $set: update, $inc: { revision: 1 } },
      { session },
    );
    await Student.updateOne(
      { _id: a.studentId, "screening.stage2.attemptId": a._id },
      {
        $set: {
          currentStage: qualification.status === "qualified" ? 3 : 2,
          "screening.stage2": {
            attemptId: a._id,
            status: "submitted",
            marks: result.total,
            qualification: qualification.status,
            canProceedToStage3: qualification.status === "qualified",
          },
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
  const campaign = await cohorts().findOne({ _id: id });
  if (!campaign || campaign.status === "closed") return;
  const all = await attempts()
    .find({ cohort: id, status: "submitted" })
    .toArray();
  const ranking = ranks(
      all.map((a) => a.result!.total),
      campaign.limit,
    ),
    now = Date.now();
  await mongoose.connection.transaction(async (session) => {
    if (campaign.mode === "top_n")
      for (const [i, a] of all.entries()) {
        const qualification = {
          ...a.qualification!,
          ...ranking[i],
          finalisedAt: now,
        };
        await attempts().updateOne(
          { _id: a._id },
          { $set: { qualification } },
          { session },
        );
        await Student.updateOne(
          { _id: a.studentId, "screening.stage2.attemptId": a._id },
          {
            $set: {
              currentStage: qualification.status === "qualified" ? 3 : 2,
              "screening.stage2.qualification": qualification.status,
              "screening.stage2.canProceedToStage3":
                qualification.status === "qualified",
            },
          },
          { session },
        );
      }
    await cohorts().updateOne(
      { _id: id },
      { $set: { status: "closed", rankingFinalised: true, closedAt: now } },
      { session },
    );
  });
}
