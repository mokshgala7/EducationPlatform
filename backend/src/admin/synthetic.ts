import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

// A read-only export from the isolated QA run. Never join it to students,
// production metrics, exports, email recipients or assessment queues.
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
