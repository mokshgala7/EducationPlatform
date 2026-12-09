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
