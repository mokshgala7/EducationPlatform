import { initStage4, sweepStage4 } from "./stage4/store";
import { initReports } from "./scoring/report";
import { initAccessCodes } from "./access/codes";
import { initProctoring, sweepProctoring } from "./proctoring/store";
import {initStage3,sweepStage3} from "./stage3/store";
import {initStorage,sweep} from "./assessment/store";
import "dotenv/config";
import dotenv from "dotenv";
import path from "node:path";
import { kickAiMarking } from "./stage3/ai";
// The Claude (Anthropic) key for automatic Stage 3 marking lives in a private file on the server (never in Git).
dotenv.config({ path: path.resolve(__dirname, "../private/claude.env"), quiet: true });
import mongoose from "mongoose";
import { createApp } from "./app";
import { Student } from "./student";
import { configure } from "./eligibility";
async function start() {
  const {
    MONGODB_URI,
    FRONTEND_URL,
    ELIGIBILITY_MODE,
    ACADEMIC_RULES_JSON,
    PORT,
    API_HOST,
    RENDER,
  } = process.env;
  if (!MONGODB_URI || !FRONTEND_URL) throw Error("Missing configuration");
  const app = createApp(
    configure(ELIGIBILITY_MODE, ACADEMIC_RULES_JSON),
    FRONTEND_URL.split(",").map((s) => new URL(s.trim()).origin),
    // Proxies in front of the API (Render's router, or Caddy on AWS), so rate limits see each student's own address.
    process.env.TRUST_PROXY_HOPS ? Number(process.env.TRUST_PROXY_HOPS) : RENDER === "true" ? 1 : 0,
  );
  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await Student.init();
  await initStorage();
  await initStage3();
  await initStage4();
  await initReports();
  await initProctoring();
  await initAccessCodes();
  let sweeping=false;
  async function reconcile(){
    if(sweeping)return;
    sweeping=true;
    try{await Promise.all([sweep(), sweepStage3(), sweepStage4()]);}catch{console.error("Assessment expiration reconciliation will retry.");}
    finally{sweeping=false;}
    kickAiMarking(); // Stage 3 answers submitted or timed out, and retries after a Claude error
  }
  void reconcile();
  setInterval(reconcile,15000).unref();
  const retention = () => sweepProctoring().catch(() => console.error("Proctoring retention sweep will retry."));
  void retention();
  setInterval(retention, 60 * 60_000).unref();
  app.listen({ port: Number(PORT || 5000), host: API_HOST }, () => console.log("Screening API ready."));
}
start().catch(() => {
  console.error(
    "Startup failed. Check database access and screening configuration.",
  );
  process.exit(1);
});
