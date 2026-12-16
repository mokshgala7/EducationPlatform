import { Link } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import { InstitutionalHeader } from "../components";
import { RetryRequest } from "./RetryRequest";

/** Shown after a stage is submitted: the student continues to the next stage. */
export function SubmissionConfirmation({ stage, nextStagePath }: { stage: 2 | 3; nextStagePath: string }) {
  return (
    <div className="exam">
      <InstitutionalHeader />
      <main className="exam-document submitted-page">
        <section className="submitted-card" aria-labelledby="submitted-title">
          <CircleCheck className="submitted-icon" size={44} aria-hidden="true" />
          <h1 id="submitted-title">Stage {stage} submitted</h1>
          <p>Your answers have been saved. Continue to Stage {stage + 1} when you are ready.</p>
          <Link className="dark-btn" to={nextStagePath}>Go to Stage {stage + 1}</Link>
        </section>
        <div className="submitted-help">
          <RetryRequest stage={stage} />
        </div>
      </main>
    </div>
  );
}
