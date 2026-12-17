import { useCallback, useEffect, useMemo, useState } from "react";
import type { EditableQuestion, QuestionEdit } from "@bfsi/validation";
import { adminRequest, Loading } from "./Admin";

const stageNames: Record<2 | 3 | 4, string> = { 2: "Stage 2", 3: "Stage 3", 4: "Stage 4" };
const when = (ms: number) => new Date(ms).toLocaleString();

/** Admin "Assessment" section: edit the wording of any question, its options and (Stage 2) the answer key. */
export function AssessmentQuestionsPage({ token }: { token: string }) {
  const [stage, setStage] = useState<2 | 3 | 4>(2);
  const [rows, setRows] = useState<EditableQuestion[]>();
  const [error, setError] = useState("");
  const [group, setGroup] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string>();
  const load = useCallback(async () => {
    setRows(undefined); setError(""); setOpen(undefined);
    try {
      const list = await adminRequest<EditableQuestion[]>("/questions", token, { stage });
      setRows(list);
      setGroup(list[0]?.group ?? "");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load questions."); }
  }, [stage, token]);
  useEffect(() => { void load(); }, [load]);
  const groups = useMemo(() => [...new Set((rows ?? []).filter(r => r.stage === stage).map(r => r.group))], [rows, stage]);
  // Only this stage's rows: right after switching stages the previous stage's list is still loaded.
  const shown = (rows ?? []).filter(r => r.stage === stage && r.group === group &&
    (!search.trim() || (r.id + " " + r.label + " " + r.fields.map(f => f.value).join(" ")).toLowerCase().includes(search.trim().toLowerCase())));
  return (
    <>
      <div className="bs-head"><h1>Assessment</h1>
        <div className="bs-head-actions bs-chips" role="group" aria-label="Stage">
          {([2, 3, 4] as const).map(s => (
            <button key={s} type="button" className="bs-chip" aria-pressed={stage === s} onClick={() => setStage(s)}>{stageNames[s]}</button>
          ))}
        </div>
      </div>
      <p className="bs-hint">Edit the wording of any question and its options{stage === 2 ? ", and the answer to typed questions" : ""}. The number of questions, their IDs, sets, difficulty and scoring stay the same. Changes apply straight away{stage === 4 ? " to attempts started after saving" : ""} and are recorded in the Activity Logs.</p>
      {stage === 3 && <p className="bs-hint">The expected answer, model answer, key elements, explanation and answer-approach descriptions are the marking reference shown to evaluators, and the reference an AI marker will use. Each approach's score ceiling stays fixed.</p>}
      {!rows ? <Loading error={error} /> : <>
        <div className="bs-filters">
          <div className="bs-chips" role="group" aria-label="Section">
            {groups.map(g => <button key={g} type="button" className="bs-chip" aria-pressed={group === g} onClick={() => { setGroup(g); setOpen(undefined); }}>{g}</button>)}
          </div>
          <input type="search" placeholder="Search questions" aria-label="Search questions" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <ol className="bs-questions">
          {shown.map(q => (
            <li key={q.id}>
              {open === q.id
                ? <QuestionForm token={token} question={q} close={() => setOpen(undefined)}
                    saved={next => setRows(list => list?.map(r => r.id === next.id ? next : r))} />
                : <div className="bs-question-row">
                    <span className="mono">{q.id}</span>
                    <div><p>{(q.fields.find(f => f.key === "question" || f.key === "stem" || f.key === "text") ?? q.fields[0])?.value}</p>
                      <small>{q.label}{q.edited ? ` · edited ${when(q.edited.at)} by ${q.edited.by}` : ""}</small></div>
                    <button type="button" className="bs-btn small" onClick={() => setOpen(q.id)}>Edit</button>
                  </div>}
            </li>
          ))}
          {!shown.length && <li className="bs-empty">No questions match.</li>}
        </ol>
      </>}
    </>
  );
}

function QuestionForm({ token, question, close, saved }: {
  token: string; question: EditableQuestion; close: () => void; saved: (q: EditableQuestion) => void;
}) {
  const [fields, setFields] = useState(() => Object.fromEntries(question.fields.map(f => [f.key, f.value])));
  const [options, setOptions] = useState(() => Object.fromEntries(question.options.map(o => [o.id, o.text])));
  const [correct, setCorrect] = useState(question.correct?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage("");
    try {
      const body: QuestionEdit = {
        stage: question.stage, id: question.id, fields,
        ...(question.options.length ? { options } : {}),
        ...(question.correct && !question.correct.locked ? { correct } : {}),
      };
      saved(await adminRequest<EditableQuestion>("/questions/save", token, body));
      close();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  return (
    <form className="bs-question-form" onSubmit={save} aria-label={`Edit question ${question.id}`}>
      <h2><span className="mono">{question.id}</span> {question.label}</h2>
      {question.fields.map(f => (
        <label key={f.key} className="bs-field">{f.label}
          {f.multiline
            ? <textarea rows={Math.min(10, Math.max(3, Math.ceil(f.value.length / 90)))} value={fields[f.key]} required={f.key !== "explanation"}
                onChange={e => setFields(v => ({ ...v, [f.key]: e.target.value }))} />
            : <input value={fields[f.key]} required onChange={e => setFields(v => ({ ...v, [f.key]: e.target.value }))} />}
        </label>
      ))}
      {question.options.length > 0 && (
        <fieldset className="bs-field"><legend>Options</legend>
          {question.options.map(o => (
            <label key={o.id} className="bs-option-edit"><span className="mono">{o.id}</span>
              <input value={options[o.id]} required onChange={e => setOptions(v => ({ ...v, [o.id]: e.target.value }))} />
            </label>
          ))}
        </fieldset>
      )}
      {question.correct?.locked && (
        <div className="bs-field">Correct answer
          <p className="bs-locked-key"><strong>{question.correct.value} — {options[question.correct.value]}</strong>
            <small>Fixed: scores come from the option the scoring configuration rates as correct, so it can't be changed here. You can still edit the option's wording.</small></p>
        </div>
      )}
      {question.correct && !question.correct.locked && (
        <label className="bs-field">Correct answer
          {question.correct.choices
            ? <select value={correct} onChange={e => setCorrect(e.target.value)}>
                {question.correct.choices.map(c => <option key={c} value={c}>{c} — {options[c]}</option>)}
              </select>
            : <input value={correct} required onChange={e => setCorrect(e.target.value)} />}
        </label>
      )}
      {message && <p role="alert" className="bs-error">{message}</p>}
      <div className="bs-form-actions">
        <button type="submit" className="bs-btn primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        <button type="button" className="bs-btn" disabled={busy} onClick={close}>Cancel</button>
      </div>
    </form>
  );
}
