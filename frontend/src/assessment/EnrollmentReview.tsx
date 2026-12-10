import { useState } from "react";
import { Link } from "react-router-dom";
import type { EnrollmentReview } from "@bfsi/validation";
import { InstitutionalHeader } from "../components";
import { DeveloperReview, fetchReview } from "./DeveloperReview";
import "./exam.css";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0,
});
const percentage = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

function marks(value: number | null) {
  return value === null ? "—" : percentage.format(value) + "%";
}
function degree({ cgpa, scale }: EnrollmentReview["students"][number]["undergraduate"]) {
  return cgpa === null || scale === null ? "—" : `${cgpa} / ${scale}`;
}

function Enrollments({ initial, reviewKey }: { initial: EnrollmentReview; reviewKey: string }) {
  const [list, setList] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadMore() {
    setBusy(true);
    setError("");
    try {
      const next = await fetchReview<EnrollmentReview>("/stage1/review", reviewKey, { cursor: list.nextCursor }, false);
      setList(old => ({ students: [...old.students, ...next.students], nextCursor: next.nextCursor }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load more students.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Stage 1 Enrollments</h1>
      {list.students.length ? (
        <div className="stage3-table">
          <table>
            <thead><tr>
              <th>Student</th><th>Roll number</th><th>Class 10</th><th>Class 12</th>
              <th>Graduation CGPA</th><th>MBA CGPA</th><th>Academic average</th>
              <th>Discount</th><th>Amount payable</th>
            </tr></thead>
            <tbody>
              {list.students.map(student => (
                <tr key={student.rollNumber}>
                  <td>{student.name}</td><td>{student.rollNumber}</td>
                  <td>{marks(student.class10)}</td><td>{marks(student.class12)}</td>
                  <td>{degree(student.undergraduate)}</td><td>{degree(student.mba)}</td>
                  <td>{marks(student.discount?.academicAverage ?? null)}</td>
                  <td>{marks(student.discount?.discount ?? null)}</td>
                  <td>{student.discount ? rupees.format(student.discount.finalFee) : "Pending"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No students have enrolled yet.</p>}
      {error && <p role="alert">{error}</p>}
      {list.nextCursor && <button className="dark-btn" disabled={busy} onClick={() => void loadMore()}>
        {busy ? "Loading…" : "Load more"}
      </button>}
    </>
  );
}

export default function EnrollmentReviewPage() {
  return (
    <div className="exam">
      <InstitutionalHeader home />
      <main className="exam-document">
        <p><Link className="return-link" to="/stage-1">Back to enrollment</Link></p>
        <DeveloperReview title="Stage 1 Developer Review"
          load={key => fetchReview<EnrollmentReview>("/stage1/review", key, {}, false)}
          render={(initial, key) => <Enrollments initial={initial} reviewKey={key} />} />
      </main>
    </div>
  );
}
