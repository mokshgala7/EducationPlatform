import type { CandidateDetail } from "@bfsi/validation";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

// A read-only export from the isolated QA run. Never insert these
// records into the student database, exports, email or assessment queues.
const score = z.string().regex(/^(?:[0-9]\.\d{2}|10\.00)$/);
const snapshot = z.object({
  date: z.string().date(),
  parameters: z.array(z.string()).length(20),
  categories: z.array(z.string()).length(5),
  rows: z.array(z.object({
    id: z.string().regex(/^BFSI-QA-\d{3}$/),
    set: z.enum(["A", "B", "C"]),
    answered: z.tuple([z.number().int().min(0).max(50), z.number().int().min(0).max(3), z.number().int().min(0).max(93)]),
    parameters: z.array(score).length(20),
    categories: z.array(score).length(5),
    combined: z.string().regex(/^(?:[0-9]|[1-4]\d)\.\d{2}$|^50\.00$/),
    classification: z.enum(["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS"]),
    boundary: z.boolean(),
  })).max(100),
});

export async function syntheticCandidates() {
  try {
    const file = await readFile(resolve(__dirname, "../../private/qa-candidates.json"), "utf8");
    return snapshot.parse(JSON.parse(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

// Published with the release, outside the web root. Only the administrator
// read paths consult this file. Synthetic IDs cannot resolve to MongoDB IDs.
const profile = z.custom<CandidateDetail>(value => {
  const d = value as CandidateDetail | undefined;
  const id = d?.row?.studentId;
  return !!id && /^BFSI-QA-\d{3}$/.test(id) && d.row.testStudent === true &&
    d.row.displayId === id && d.report?.student.id === id &&
    d.report.parameters.length === 19 && d.report.categories.length === 5 &&
    d.stage2?.details.length === 50 && d.stage4?.length === 93 &&
    d.stage3?.status === "evaluated" && d.stage3.cases.length === 3;
});

async function loadProfiles(): Promise<CandidateDetail[]> {
  try {
    const file = await readFile(resolve(__dirname, "../../private/qa-profiles.json"), "utf8");
    const records = z.array(profile).max(100).parse(JSON.parse(file));
    if (new Set(records.map(d => d.row.studentId)).size !== records.length)
      throw new Error("Duplicate QA candidate");
    return records;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.error("Cannot load the private QA profiles.");
    return [];
  }
}

let profiles: Promise<CandidateDetail[]> | undefined;
export function syntheticProfiles() {
  return profiles ??= loadProfiles();
}

export async function syntheticDetail(id: string) {
  if (!id.startsWith("BFSI-QA-")) return undefined;
  return (await syntheticProfiles()).find(d => d.row.studentId === id);
}
