import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { StudentResults } from "@bfsi/validation";
import { apiUrl, assessmentKey, studentHeaders } from "../api";
import { InstitutionalHeader } from "../components";
import "./results.css";

type Parameter = NonNullable<StudentResults["parameters"]>[number];
const SIZE = 560, C = SIZE / 2, R = 190;

function point(index: number, count: number, value: number) {
  const angle = -Math.PI / 2 + (index / count) * Math.PI * 2;
  return [C + Math.cos(angle) * R * value / 10, C + Math.sin(angle) * R * value / 10] as const;
}

/**
 * Twenty-parameter radar chart. Each axis runs from 0 (centre) to 10 (edge). A parameter that could not be scored
 * has no point: it is shown as missing, never as zero. Selecting a point or a row shows its name and score.
 */
export function Radar({ parameters, selected, select }: { parameters: Parameter[]; selected?: string; select: (id: string) => void }) {
  const n = parameters.length;
  const scored = parameters.map((p, i) => ({ p, i, v: p.score === null ? null : Number(p.score) }));
  // The outline joins consecutive scored parameters only; a missing parameter breaks the line.
  const segments: string[] = [];
  let run: string[] = [];
  for (const s of [...scored, scored[0]]) {
    if (s.v === null) { if (run.length > 1) segments.push(run.join(" ")); run = []; continue; }
    run.push(point(s.i, n, s.v).join(","));
  }
  if (run.length > 1) segments.push(run.join(" "));
  const complete = scored.every(s => s.v !== null);
  const active = parameters.find(p => p.id === selected);
  return (
    <figure className="radar">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-labelledby="radar-title radar-desc">
        <title id="radar-title">Competency profile radar chart</title>
        <desc id="radar-desc">Twenty competency parameters, each scored out of 10. The table below lists every score.</desc>
        {[2, 4, 6, 8, 10].map(ring => (
          <polygon key={ring} className="radar-ring"
            points={parameters.map((_, i) => point(i, n, ring).join(",")).join(" ")} />
        ))}
        {parameters.map((p, i) => {
          const [x, y] = point(i, n, 10);
          const [lx, ly] = point(i, n, 11.4);
          return (
            <g key={p.id}>
              <line className={"radar-axis" + (p.id === selected ? " selected" : "")} x1={C} y1={C} x2={x} y2={y} />
              <text className={"radar-label" + (p.score === null ? " missing" : "")} x={lx} y={ly}
                textAnchor={Math.abs(lx - C) < 8 ? "middle" : lx > C ? "start" : "end"} dominantBaseline="middle">
                {p.id.replace("P", "")}{p.score === null ? " ·" : ""}
              </text>
            </g>
          );
        })}
        {[2, 4, 6, 8, 10].map(ring => (
          <text key={ring} className="radar-scale" x={C + 4} y={C - R * ring / 10 - 3}>{ring}</text>
        ))}
        {complete && <polygon className="radar-area" points={segments[0]} />}
        {segments.map(s => <polyline key={s} className="radar-line" points={s} />)}
        {scored.map(({ p, i, v }) => {
          if (v === null) return null;
          const [x, y] = point(i, n, v);
          return (
            <g key={p.id} className={"radar-point" + (p.id === selected ? " selected" : "")}>
              <circle cx={x} cy={y} r={p.id === selected ? 6 : 4.5} />
              <circle className="radar-hit" cx={x} cy={y} r={14} tabIndex={0} role="button"
                aria-label={`${p.name}: ${p.score} out of 10`}
                onClick={() => select(p.id)} onMouseEnter={() => select(p.id)} onFocus={() => select(p.id)}
                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") select(p.id); }} />
            </g>
          );
        })}
      </svg>
      <figcaption aria-live="polite">
        {active
          ? <><strong>{active.id.replace("P", "")} · {active.name}</strong> {active.score === null ? "Not scored" : `${active.score} / 10`}</>
          : "Select a point or a row to see the parameter."}
      </figcaption>
    </figure>
  );
}

export default function Results() {
  const [data, setData] = useState<StudentResults>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string>();
  useEffect(() => {
    void (async () => {
      const token = await assessmentKey();
      if (!token) throw new Error("Complete registration to view your results.");
      const response = await fetch(apiUrl("/results"), { headers: studentHeaders(token), signal: AbortSignal.timeout(30_000) });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new Error(body?.message || "Results are unavailable. Try again later.");
      setData(body);
    })().catch(e => setError(e instanceof Error ? e.message : "Results are unavailable."));
  }, []);
  const parameters = data?.parameters ?? [];
  return (
    <div className="exam">
      <InstitutionalHeader />
      <main className="exam-document results-page">
        <h1>Your Competency Profile</h1>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p>Loading your results…</p>}
        {data?.status === "in_progress" && <>
          <p>Your profile appears here after you complete all four stages.</p>
          <ul className="rules">
            <li>Stage 2 {data.stages.stage2 ? "submitted" : "not yet submitted"}{!data.stages.stage2 && <> · <Link to="/stage-2">Open Stage 2</Link></>}</li>
            <li>Stage 3 {data.stages.stage3 ? "submitted" : "not yet submitted"}{!data.stages.stage3 && <> · <Link to="/stage3">Open Stage 3</Link></>}</li>
            <li>Stage 4 {data.stages.stage4 ? "submitted" : "not yet submitted"}{!data.stages.stage4 && <> · <Link to="/stage-4">Open Stage 4</Link></>}</li>
          </ul>
        </>}
        {data?.status === "awaiting_evaluation" && (data.marking === "delayed"
          ? <p>You have completed all four stages. Your Stage 3 answers need a little more time to evaluate. Our team will review them and email your results report to the email address you registered with. Your profile will also appear here.</p>
          : <p>You have completed all four stages. Your Stage 3 answers are being evaluated. Your results report will be emailed to the email address you registered with in a few minutes. Your profile will also appear here.</p>)}
        {data?.status === "unavailable" && <p>Results are temporarily unavailable. Try again later.</p>}
        {data?.status === "ready" && <>
          <p>Each of the 20 competency parameters is scored independently out of 10. Scores are truncated to two decimal places.</p>
          <Radar parameters={parameters} selected={selected} select={setSelected} />
          <table className="results-table">
            <caption>All parameter scores</caption>
            <thead><tr><th>No.</th><th>Parameter</th><th>Score / 10</th></tr></thead>
            <tbody>
              {parameters.map(p => (
                <tr key={p.id} className={p.id === selected ? "selected" : ""}>
                  <td>{p.id.replace("P", "")}</td>
                  <td><button type="button" className="link-button" onClick={() => setSelected(p.id)}>{p.name}</button></td>
                  <td>{p.score === null ? <span className="missing-score">Not scored</span> : p.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="metadata">Generated {new Date(data.generatedAt!).toLocaleString()}. This profile is a prototype screening output, not a validated admission or employment decision.</p>
        </>}
      </main>
    </div>
  );
}
