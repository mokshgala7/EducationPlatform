import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { college } from "@bfsi/validation";
import { Student } from "./student";
import { ExamError } from "./assessment/store";
import { isTester, randomFillEnabled, testingEnabled } from "./testing";

export function prototypeSession(enabled: boolean) {
  const router = Router();
  // Testing aids are shown only to authorised testers when the server's testing mode is on.
  router.get("/settings", async (req, res) => {
    const tester = await isTester(req);
    res.set("Cache-Control", "no-store").json({ testingMode: testingEnabled(), tester, autofill: tester, randomFill: randomFillEnabled(), directStageAccess: enabled });
  });
  router.post("/session", rateLimit({ windowMs: 60_000, limit: 60 }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled) {
      res.json({ enabled: false });
      return;
    }
    const token = req.get("Idempotency-Key") ?? "";
    if (!z.string().uuid().safeParse(token).success)
      throw new ExamError(400, "A valid prototype session key is required.");

    const ownerHash = createHash("sha256").update(token).digest("hex");
    const rollNumber = "DEMO-" + ownerHash.slice(0, 16).toUpperCase();
    try {
      await Student.updateOne(
        { ownerHash, prototypeSession: true },
        { $setOnInsert: { fullName: "Demo Candidate", college, rollNumber, rollKey: rollNumber } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000 ||
          !await Student.exists({ ownerHash, prototypeSession: true })) throw error;
    }
    res.json({ enabled: true });
  });
  return router;
}
