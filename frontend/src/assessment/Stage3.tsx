import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bookmark, ChevronUp } from "lucide-react";
import {
  minimumWords,
  type CaseQuestion,
  type SetId,
  type WrittenView,
  type WrittenResponse,
} from "@bfsi/validation";
import { InstitutionalHeader } from "../components";
import { Modal } from "./Exam";
import { useWritten } from "./useWritten";
import "./exam.css";

const title = "Stage 3: Applied Financial Learning Assessment";
const empty: WrittenResponse = { text: "", words: 0, marked: false };
const percent = (n: number) => ((n / 1500) * 100).toFixed(2) + "%";
function Guidance() {
  return (
    <ul className="rules">
      <li>
        You will be provided with financial concepts and a practical case study
        for each question. Read the learning material carefully and write a
        structured response recommending an appropriate solution. Explain what
        you recommend, why you recommend it and how it should be implemented.
        Consider relevant risks and alternative solutions.
      </li>
      <li>
        The learning material stays available while you write. You may revisit
        questions and edit responses until the timer expires.
      </li>
      <li>
        Aim for at least {minimumWords} words per response. Short and unanswered
        responses are permitted. There is no negative marking.
      </li>
      <li>
        The timer runs for 20 minutes and cannot be paused. Your saved responses
        submit automatically at zero. You can also submit early from Check Your
        Work.
      </li>
    </ul>
  );
}
function Reference({ q }: { q: CaseQuestion }) {
  if (!q.reference) return null;
  return (
    <details className="answer-info">
      <summary>Model answer and explanation</summary>
      <p>
        <strong>Expected answer</strong> {q.reference.expected}
      </p>
      <p>
        <strong>Model answer</strong> {q.reference.model}
      </p>
      <p>
        <strong>Expected response elements</strong> {q.reference.elements}
      </p>
      <p>
        <em>{q.reference.explanation}</em>
      </p>
    </details>
  );
}
function Completion({ view }: { view: WrittenView }) {
  const a = view.attempt!,
    evaluation = a.evaluation!,
    progress = view.progression;
  const responses = a.questions.map((q) => a.responses[q.id] ?? empty);
  const elapsed = Math.max(
    0,
    Math.floor((a.submittedAt! - a.startedAt) / 1000),
  );
  const answered = responses.filter((r) => r.words > 0).length;
  return (
    <>
      <InstitutionalHeader />
      <main className="exam-document report">
        <h1>Stage 3 Assessment Completed</h1>
        <p>
          {view.student.fullName} · {view.student.rollNumber}
          <br />
          {view.student.college}
        </p>
        <p>
          Set {a.setId} · Attempt {a.id}
          <br />
          Submitted {new Date(a.submittedAt!).toLocaleString()} · Time taken:{" "}
          {Math.floor(elapsed / 60)} min {elapsed % 60} sec
        </p>
        {a.showAnswers && (
          <p className="exam-note">
            Demonstration attempt. Reference answers were available while
            writing.
          </p>
        )}
        <p>
          {answered} answered · {3 - answered} unanswered ·{" "}
          {responses.reduce((sum, r) => sum + r.words, 0)} words
        </p>
        <h2>
          {evaluation.status === "pending"
            ? "Evaluation Pending"
            : `${evaluation.totalMarks} / 1,500 marks · ${percent(evaluation.totalMarks!)}`}
        </h2>
        <div className="stage3-table">
          <table>
            <thead>
              <tr>
                <th>Case</th>
                <th>Category</th>
                <th>Words</th>
                <th>Minimum</th>
                <th>Maximum</th>
                <th>Marks</th>
                <th>Evaluation</th>
              </tr>
            </thead>
            <tbody>
              {a.questions.map((q, i) => {
                const r = responses[i],
                  line = evaluation.lines.find((x) => x.questionId === q.id);
                return (
                  <tr key={q.id}>
                    <td>{i + 1}</td>
                    <td>{q.category}</td>
                    <td>{r.words}</td>
                    <td>{r.words >= minimumWords ? "Met" : "Below 100"}</td>
                    <td>{q.marks}</td>
                    <td>{line?.marks ?? "—"}</td>
                    <td>
                      {!r.words
                        ? "Unanswered"
                        : line?.marks == null
                          ? "Pending"
                          : "Evaluated"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <h2>Submitted responses</h2>
        {a.questions.map((q, i) => {
          const line = evaluation.lines.find((x) => x.questionId === q.id);
          return (
            <details key={q.id}>
              <summary>
                Question {i + 1} · {q.title}
              </summary>
              <p>{q.question}</p>
              <h3>Your response</h3>
              <p className="written-original">
                {responses[i].text || "Unanswered"}
              </p>
              <Reference q={q} />
              {line?.criteria && (
                <ul className="rules">
                  {line.criteria.map((c) => (
                    <li key={c.criterion}>
                      {c.criterion} · {c.marks} marks
                    </li>
                  ))}
                </ul>
              )}
              {line?.feedback && <p>{line.feedback}</p>}
            </details>
          );
        })}
        {evaluation.strengths && (
          <p>
            <strong>Strengths</strong> {evaluation.strengths}
          </p>
        )}
        {evaluation.improvements && (
          <p>
            <strong>Areas for improvement</strong> {evaluation.improvements}
          </p>
        )}
        {evaluation.feedback && <p>{evaluation.feedback}</p>}
        <h2>Progress through all stages</h2>
        <p>
          Stage 1 ·{" "}
          {progress.academic === "eligible"
            ? "Academically eligible"
            : "Prototype progression approved"}
        </p>
        <p>
          Stage 2 · {progress.stage2Marks} / 1,500 (
          {percent(progress.stage2Marks)}) ·{" "}
          {progress.simulated ? "Simulated qualification" : "Qualified"}
        </p>
        <ul className="rules">
          {progress.categories.map((c) => (
            <li key={c.name}>
              {c.name} · {c.earned} / {c.maximum}
            </li>
          ))}
        </ul>
        <p>
          Stage 3 · Completed ·{" "}
          {evaluation.totalMarks === null
            ? "Evaluation Pending"
            : `${evaluation.totalMarks} / 1,500`}
        </p>
        <p>Combined maximum across Stages 2 and 3 · 3,000 marks</p>
        <p className="exam-note">Stage 4 is under development.</p>
      </main>
    </>
  );
}
export default function Stage3() {
  const exam = useWritten(),
    v = exam.view,
    a = v?.attempt;
  const [params, setParams] = useSearchParams();
  const review = params.get("view") === "review";
  function showPage(review = false) {
    const next = new URLSearchParams(params);
    if (review) next.set("view", "review");
    else next.delete("view");
    setParams(next);
  }
  const [set, setSet] = useState<SetId>(),
    [dialog, setDialog] = useState<
      "confirm" | "directions" | "questions" | "submit" | null
    >(null);
  const [hidden, setHidden] = useState(
    () => sessionStorage.getItem("stage3-hide") === "yes",
  );
  const [split, setSplit] = useState(
    () => Number(sessionStorage.getItem("stage3-split")) || 50,
  );
  const area = useRef<HTMLElement>(null);
  function resize(n: number) {
    n = Math.min(68, Math.max(32, n));
    setSplit(n);
    sessionStorage.setItem("stage3-split", String(n));
  }
  const feedback = exam.error && (
    <div role="alert" className="exam-feedback">
      {exam.error} <button onClick={() => void exam.retry()}>Retry</button>
    </div>
  );
  if (exam.denied)
    return (
      <div className="exam">
        <InstitutionalHeader />
        <main className="exam-document">
          <h1>Stage 2 qualification required</h1>
          <p>Stage 3 opens after your Stage 2 qualification is confirmed.</p>
          <Link className="dark-btn" to="/stage-2">
            Return to Stage 2
          </Link>
        </main>
      </div>
    );
  if (!v)
    return (
      <main className="exam exam-document">
        {feedback || "Checking Stage 3 access…"}
      </main>
    );
  if (a?.submittedAt)
    return (
      <div className="exam">
        {feedback}
        <Completion view={v} />
      </div>
    );
  if (!a)
    return (
      <div className="exam">
        <InstitutionalHeader />
        {feedback}
        <main className="exam-document">
          <h1>{title}</h1>
          <p>
            {v.student.fullName} · Roll number {v.student.rollNumber}
          </p>
          {v.progression.simulated && (
            <p className="exam-note">
              Access granted through a simulated Stage 2 qualification.
            </p>
          )}
          <div className="intro-columns">
            <section>
              <h2>Before you begin</h2>
              <Guidance />
            </section>
            <section>
              <h2>Marking scheme</h2>
              <p>3 questions · 1,500 marks · 20 minutes</p>
              <table>
                <thead>
                  <tr>
                    <th>Question</th>
                    <th>Maximum marks</th>
                  </tr>
                </thead>
                <tbody>
                  {[300, 500, 700].map((n, i) => (
                    <tr key={n}>
                      <td>{i + 1}</td>
                      <td>{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
          {v.selection === "manual" ? (
            <fieldset className="set-picker">
              <legend>Choose your question set</legend>
              <div>
                {(["A", "B", "C"] as const).map((s) => (
                  <label key={s}>
                    <input
                      type="radio"
                      name="stage3-set"
                      checked={set === s}
                      onChange={() => setSet(s)}
                    />{" "}
                    Set {s}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p>Your question set will be assigned when you start.</p>
          )}
          <button
            className="dark-btn"
            disabled={exam.busy || (v.selection === "manual" && !set)}
            onClick={() => setDialog("confirm")}
          >
            Confirm &amp; Start Assessment
          </button>
          {dialog === "confirm" && (
            <Modal
              title={set ? "Start Set " + set + "?" : "Start Stage 3?"}
              close={() => {
                if (!exam.busy) setDialog(null);
              }}
            >
              <p>
                Your set is permanent and the 20-minute countdown starts
                immediately.
              </p>
              {feedback}
              <button
                className="dark-btn"
                disabled={exam.busy}
                onClick={async () => {
                  await exam.start(set);
                  setDialog(null);
                }}
              >
                Start assessment
              </button>
            </Modal>
          )}
        </main>
      </div>
    );
  const q = a.questions[a.index],
    all = {
      ...a.responses,
      ...(exam.draft ? { [exam.draft.id]: exam.draft.response } : {}),
    },
    r = all[q.id] ?? empty,
    disabled = exam.busy || exam.remaining <= 0;
  const time = [Math.floor(exam.remaining / 60), exam.remaining % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
  async function go(index: number) {
    setDialog(null);
    await exam.go(index);
    showPage();
  }
  async function showReview() {
    if (await exam.flush()) {
      setDialog(null);
      showPage(true);
    }
  }
  const navigator = (
    <div className="question-grid stage3-grid">
      {a.questions.map((item, i) => (
        <button
          key={item.id}
          disabled={disabled}
          className={all[item.id]?.words ? "answered" : ""}
          aria-current={a.index === i ? "step" : undefined}
          aria-label={`Question ${i + 1}${all[item.id]?.marked ? ", marked for review" : ""}`}
          onClick={() => void go(i)}
        >
          {i + 1}
          {all[item.id]?.marked && (
            <Bookmark className="grid-flag" size={12} fill="currentColor" />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <div className="exam workspace">
      <header className="exam-top">
        <div>
          <strong>{title}</strong>
          <div className="top-links">
            Set {a.setId} ·{" "}
            <button onClick={() => setDialog("directions")}>Directions</button>
          </div>
        </div>
        <div className="clock">
          {!hidden && <time aria-label="Remaining time">{time}</time>}
          <button
            onClick={() => {
              setHidden(!hidden);
              sessionStorage.setItem("stage3-hide", hidden ? "no" : "yes");
            }}
          >
            {hidden ? "Show" : "Hide"}
          </button>
        </div>
        <div className="save-status" role="status">
          {exam.remaining === 0
            ? "Time expired · submitting"
            : exam.draft
              ? exam.error
                ? "Response not yet saved"
                : "Saving…"
              : a.showAnswers
                ? "Prototype · Saved"
                : "Saved"}
        </div>
      </header>
      <div className="institution-strip">KUNAL SIR'S EDUCATIONAL PLATFORM</div>
      {feedback}
      {review ? (
        <main className="review-body">
          <section>
            <h1>Check Your Work</h1>
            <p>
              You can revise your responses until you submit or time expires. If
              you wait, submission is automatic.
            </p>
            {a.questions.some(
              (item) => (all[item.id]?.words ?? 0) < minimumWords,
            ) && (
              <p className="exam-note">
                One or more responses are below 100 words. You can still finish
                the assessment.
              </p>
            )}
            <ol className="stage3-review">
              {a.questions.map((item, i) => {
                const response = all[item.id] ?? empty;
                return (
                  <li key={item.id}>
                    <button disabled={disabled} onClick={() => void go(i)}>
                      Question {i + 1} · {item.title}
                    </button>
                    <p>
                      {response.words} words ·{" "}
                      {response.words >= minimumWords
                        ? "Minimum met"
                        : response.words
                          ? "Below minimum"
                          : "Unanswered"}
                      {response.marked ? " · Marked for review" : ""}
                    </p>
                  </li>
                );
              })}
            </ol>
            <div className="review-actions">
              <button onClick={() => showPage()}>Return to assessment</button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() => setDialog("submit")}
              >
                Submit Test
              </button>
            </div>
          </section>
        </main>
      ) : (
        <main
          ref={area}
          className="exam-panes"
          style={{
            gridTemplateColumns: `minmax(0,${split}fr) 12px minmax(0,${100 - split}fr)`,
          }}
        >
          <section className="question-material stage3-theory" key={q.id}>
            <h2>Financial learning material</h2>
            {q.concepts.map((c, i) => (
              <article key={c.title}>
                <h3>
                  Concept {i + 1} · {c.title}
                </h3>
                <p>{c.text}</p>
              </article>
            ))}
          </section>
          <div
            className="divider"
            role="separator"
            aria-orientation="vertical"
            aria-label="Adjust panel widths"
            aria-valuemin={32}
            aria-valuemax={68}
            aria-valuenow={Math.round(split)}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                resize(split + (e.key === "ArrowLeft" ? -2 : 2));
              }
            }}
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              if (
                e.currentTarget.hasPointerCapture(e.pointerId) &&
                area.current
              ) {
                const b = area.current.getBoundingClientRect();
                resize((100 * (e.clientX - b.left)) / b.width);
              }
            }}
          >
            <span>⋮</span>
          </div>
          <section
            className="response-panel stage3-response"
            key={"response-" + q.id}
          >
            <header>
              <b>{a.index + 1}</b>
              <button
                disabled={disabled}
                aria-pressed={r.marked}
                onClick={() => exam.edit(r.text, !r.marked, true)}
              >
                <Bookmark size={16} fill={r.marked ? "currentColor" : "none"} />
                Mark for Review
              </button>
            </header>
            <h2>{q.title}</h2>
            <p>{q.question}</p>
            <label className="typed">
              Your written response
              <textarea
                disabled={disabled}
                value={r.text}
                onChange={(e) => exam.edit(e.target.value, r.marked)}
                onBlur={() => void exam.flush()}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="written-count"
              />
            </label>
            <p id="written-count" className="written-count">
              {r.words} words /{" "}
              {r.words >= minimumWords ? "Minimum met" : "Minimum 100"}
              {r.words > 0 && r.words < minimumWords
                ? " · Below expected length"
                : ""}
            </p>
            <p className="written-count">Category: {q.category}</p>
            <Reference q={q} />
          </section>
        </main>
      )}
      <footer className="exam-footer">
        <span>
          {v.student.fullName}
          <small>{v.student.rollNumber}</small>
        </span>
        <button
          className="dark-btn"
          disabled={disabled}
          onClick={() => setDialog("questions")}
        >
          Question {a.index + 1} of 3 <ChevronUp size={15} />
        </button>
        <div>
          {review ? (
            <button onClick={() => showPage()}>Back</button>
          ) : (
            <>
              <button
                disabled={disabled || a.index === 0}
                onClick={() => void go(a.index - 1)}
              >
                Back
              </button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() =>
                  a.index === 2 ? void showReview() : void go(a.index + 1)
                }
              >
                {a.index === 2 ? "Review" : "Next"}
              </button>
            </>
          )}
        </div>
      </footer>
      {dialog === "submit" && (
        <Modal
          title="Submit your Stage 3 test?"
          close={() => {
            if (!exam.busy) setDialog(null);
          }}
        >
          <p>
            Submitting ends the assessment immediately. You won’t be able to
            edit your responses afterwards.
          </p>
          <p>
            Unanswered questions:{" "}
            {a.questions.filter((item) => !all[item.id]?.words).length}.
          </p>
          {exam.error && <p role="alert">{exam.error}</p>}
          <button
            className="dark-btn"
            disabled={disabled}
            onClick={async () => {
              if (await exam.submitTest()) setDialog(null);
            }}
          >
            {exam.busy ? "Submitting…" : "Submit Test"}
          </button>
        </Modal>
      )}
      {dialog === "directions" && (
        <Modal title="Assessment directions" close={() => setDialog(null)}>
          <Guidance />
        </Modal>
      )}
      {dialog === "questions" && (
        <Modal title="Questions" close={() => setDialog(null)} navigator>
          {navigator}
          <button onClick={() => void showReview()}>Go to Review Page</button>
        </Modal>
      )}
    </div>
  );
}
