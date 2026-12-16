import { Link } from "react-router-dom";
import { InstitutionalHeader } from "../components";
import { RetryRequest } from "./RetryRequest";

/** Shown after a stage is submitted: the student continues to the next stage. */
export function SubmissionConfirmation({ stage, nextStagePath }: { stage: 2 | 3; nextStagePath: string }) {
  return (
    <div className="exam">
      <InstitutionalHeader home />
      <main className="exam-document">
        <h1>Stage {stage} submitted</h1>
        <div className="submission-actions">
          <Link className="dark-btn" to={nextStagePath}>Go to Stage {stage + 1}</Link>
        </div>
        <RetryRequest stage={stage} />
      </main>
    </div>
  );
}
