import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ExamView, Item } from "@bfsi/validation";
export function Diagram({ item, option }: { item: Item; option?: string }) {
  const [zoom, setZoom] = useState(false);
  if (!item.visual || (option && !/-(002|007)$/.test(item.visual))) return null;
  const src =
    "/assets/assessment/" + item.visual + (option ? "-" + option.replace(/^opt_/, "").toUpperCase() : "") + ".svg";
  const alt = option ? "Tile pattern" : "Question diagram";
  if (option) return <img className="option-diagram" src={src} alt={alt} />;
  return (
    <figure className="exam-diagram">
      <img src={src} alt={alt} />
      <button onClick={() => setZoom(true)}>Enlarge diagram</button>
      {zoom && (
        <dialog
          open
          aria-label="Enlarged diagram"
          onKeyDown={(e) => {
            if (e.key === "Escape") setZoom(false);
          }}
        >
          <img src={src} alt={alt} />
          <button autoFocus onClick={() => setZoom(false)}>
            Close diagram
          </button>
        </dialog>
      )}
    </figure>
  );
}
export function Report({ view }: { view: ExamView }) {
  const a = view.attempt!,
    s = a.result!,
    qual = a.qualification!;
  useEffect(() => {
    let collapsed: HTMLDetailsElement[] = [];
    const expand = () => {
      collapsed = Array.from(
        document.querySelectorAll<HTMLDetailsElement>(
          ".report details:not([open])",
        ),
      );
      collapsed.forEach((d) => (d.open = true));
    };
    const restore = () => {
      collapsed.forEach((d) => (d.open = false));
      collapsed = [];
    };
    window.addEventListener("beforeprint", expand);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("beforeprint", expand);
      window.removeEventListener("afterprint", restore);
    };
  }, []);
  const seconds = Math.max(
    0,
    Math.floor((a.submittedAt! - a.startedAt) / 1000),
  );
  const pct = (n: number, max: number) => ((100 * n) / max).toFixed(2) + "%";
  return (
    <main className="exam-document report">
      <p className="eyebrow">Stage 2 · Set {a.setId}</p>
      <h1>Assessment report</h1>
      <p>
        {view.student.fullName} · {view.student.rollNumber}
        <br />
        {view.student.college}
      </p>
      <p className="metadata">
        Attempt {a.id}
        <br />
        Completed {new Date(a.submittedAt!).toLocaleString()} · Time taken:{" "}
        {Math.floor(seconds / 60)} min {seconds % 60} sec
      </p>
      {a.showAnswers && (
        <p className="exam-note">
          Demonstration result. Answers and explanations were available during
          this attempt. The qualification decision is simulated.
        </p>
      )}
      <h2>{s.total.toLocaleString()} / 1,500 marks</h2>
      <p>
        {pct(s.total, 1500)} overall · {s.answered} of 50 answered ·{" "}
        {50 - s.answered} unanswered · {s.correct} correct ·{" "}
        {s.answered - s.correct} incorrect
      </p>
      <h2>Competency scores</h2>
      <table>
        <thead>
          <tr>
            <th>Competency</th>
            <th>Marks</th>
            <th>Maximum</th>
            <th>Percentage</th>
          </tr>
        </thead>
        <tbody>
          {s.categories.map((c) => (
            <tr key={c.name}>
              <td>
                {c.name}
                <progress
                  max={c.maximum}
                  value={c.earned}
                  aria-label={c.name}
                />
              </td>
              <td>{c.earned}</td>
              <td>{c.maximum}</td>
              <td>{pct(c.earned, c.maximum)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <td>{s.total}</td>
            <td>1,500</td>
            <td>{pct(s.total, 1500)}</td>
          </tr>
        </tfoot>
      </table>
      <h2>Delayed recall</h2>
      {s.details
        .filter((d) => d.item.memory)
        .map((d) => (
          <p key={d.item.id}>
            <strong>
              {d.item.memory === "word" ? "Word" : "Number"} recall
            </strong>{" "}
            · {d.status} · {d.earned}/{d.maximum}
            <br />
            Your answer: {d.response || "Unanswered"} · Correct answer:{" "}
            {d.correct}
          </p>
        ))}
      <h2>
        {qual.status === "qualified"
          ? "Qualified for Stage 3"
          : qual.status === "not_qualified"
            ? qual.mode === "threshold"
              ? "Stage 3 Qualification Threshold Not Met"
              : "Outside the Stage 3 selection limit"
            : "Stage 3 Qualification Pending"}
      </h2>
      <p>
        {qual.mode === "threshold"
          ? "Qualification threshold: 75% (1,125 of 1,500 marks)."
          : qual.status === "pending"
            ? "Your assessment has been completed. Stage 3 qualification will be determined after the assessment window closes."
            : `Cohort rank: ${qual.rank}. Qualifying positions: ${qual.limit}.`}
        {qual.status === "tie" &&
          " A boundary tie requires administrator review."}
      </p>
      {qual.status === "qualified" && (
        <Link className="dark-btn" to="/stage3">
          Proceed to Stage 3
        </Link>
      )}
      <h2>Question-by-question results</h2>
      {s.details.map((d, i) => (
        <details key={d.item.id}>
          <summary>
            Question {i + 1} · {d.status} · {d.earned}/{d.maximum}
          </summary>
          <p>{d.item.stem}</p>
          <Diagram item={d.item} />
          {d.item.visual && /-(002|007)$/.test(d.item.visual) && (
            <div className="report-tiles">
              {d.item.options.map((o, i) => (
                <span key={o.id}>
                  {String.fromCharCode(65 + i)}{" "}
                  <Diagram item={d.item} option={o.id} />
                </span>
              ))}
            </div>
          )}
          <p>
            {d.item.category}
            <br />
            Your answer: {d.response || "Unanswered"}
            <br />
            Correct answer: {d.correct}
          </p>
          <p>{d.explanation}</p>
        </details>
      ))}
      <button className="print-btn" onClick={() => window.print()}>
        Print report
      </button>
    </main>
  );
}
