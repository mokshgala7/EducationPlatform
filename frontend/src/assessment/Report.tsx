import { useState } from "react";
import type { ExamView, Item } from "@bfsi/validation";
import { apiUrl } from "../api";
/** Students get diagrams from the API by question alias; key-protected reviews keep the static bank paths. */
export const hasOptionDiagrams = (item: Item) => item.visualOptions ?? /-(002|007)$/.test(item.visual ?? "");
export function diagramSrc(item: Item, option?: string) {
  if (item.visualUrl) return apiUrl(item.visualUrl + (option ? "/" + option : ""));
  return "/assets/assessment/" + item.visual + (option ? "-" + option.replace(/^opt_/, "").toUpperCase() : "") + ".svg";
}
export function Diagram({ item, option }: { item: Item; option?: string }) {
  const [zoom, setZoom] = useState(false);
  if (!item.visual || (option && !hasOptionDiagrams(item))) return null;
  const src = diagramSrc(item, option);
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
    s = a.result!;
  const seconds = Math.max(
    0,
    Math.floor((a.submittedAt! - a.startedAt) / 1000),
  );
  return (
    <article className="report">
      <p className="eyebrow">Stage 2{a.setId ? " · Set " + a.setId : ""}</p>
      <h1>Stage 2 competency evidence</h1>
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
          Demonstration attempt. Answers and explanations were available during this attempt.
        </p>
      )}
      <p>
        {s.answered} of 50 answered · {s.unanswered} unanswered. Stage 2 has no separate pass mark; these
        scores feed the unified competency framework, and the final report is produced after all four stages.
      </p>
      {s.parameters.length ? (
        <table>
          <thead>
            <tr>
              <th>Competency parameter</th>
              <th>Stage 2 score (out of 10)</th>
            </tr>
          </thead>
          <tbody>
            {s.parameters.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.id} · {p.name}
                  {p.score && <progress max={10} value={Number(p.score.display)} aria-label={p.name} />}
                </td>
                <td>{p.score ? p.score.display : "Insufficient evidence"}</td>
              </tr>
            ))}
            <tr>
              <td>P04 · Overall personality (workplace judgement component)</td>
              <td>{s.overallPersonality ? s.overallPersonality.display : "Insufficient evidence"}</td>
            </tr>
            <tr>
              <td>Working-memory indicator (reported only)</td>
              <td>{s.workingMemory ? s.workingMemory.display : "Insufficient evidence"}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p>The scoring configuration is not installed, so Stage 2 competency scores are unavailable.</p>
      )}
      <button className="print-btn" onClick={() => window.print()}>
        Print report
      </button>
    </article>
  );
}
