import { readFileSync } from "node:fs";
import { recordEvaluation } from "../stage3/evaluation";
import { seedStage3 } from "../stage3/bank";
import { initStage3 } from "../stage3/store";
import "dotenv/config";
import mongoose from "mongoose";
import { seed, closeCohort, sweep } from "./store";
async function run() {
  await mongoose.connect(process.env.MONGODB_URI!, {
    serverSelectionTimeoutMS: 8000,
  });
  try {
    const command = process.argv[2];
    if (command === "seed") await seed();
    else if (command === "seed-stage3") {
      await initStage3();
      await seedStage3();
    } else if (command === "evaluate-stage3")
      await recordEvaluation(JSON.parse(readFileSync(process.argv[3], "utf8")));
    else if (command === "close") await closeCohort();
    else if (command === "sweep") await sweep();
    else throw Error("Unknown operation");
    console.log("Assessment maintenance complete.");
  } finally {
    await mongoose.disconnect();
  }
}
run().catch((e) => {
  console.error(
    e.message?.startsWith("Admissions closed")
      ? e.message
      : "Assessment maintenance failed. Check configuration and replica-set access.",
  );
  process.exitCode = 1;
});
