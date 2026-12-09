import Stage3 from "./assessment/Stage3";
import Exam from "./assessment/Exam";
import { useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { CheckCircle2, ClipboardList, ListChecks } from "lucide-react";
import { submission } from "@bfsi/validation";
import { accessKey, loadRequirements, submit, SubmissionError, type Errors, type Result } from "./api";
import {
  Breadcrumb,
  Field,
  FormSection,
  InstitutionalHeader,
  Notice,
  StageProgressIndicator,
} from "./components";

type Degree = "undergraduate" | "mba";
const levels = [10, 11, 12] as const;
const degrees: Degree[] = ["undergraduate", "mba"];
function Stage1() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [completed, setCompleted] = useState({
    undergraduate: false,
    mba: false,
  });
  const [errors, setErrors] = useState<Errors>({}),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [slow, setSlow] = useState(false);
  const [retry, setRetry] = useState(false);
  const [result, setResult] = useState<Result>(),
    key = useRef(crypto.randomUUID()),
    sending = useRef(false);
  const [criteria, setCriteria] = useState<string[]>();
  useEffect(() => {
    loadRequirements().then(setCriteria).catch(() => setCriteria([]));
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const update = (id: string, v: string) => {
    setValues((old) => ({ ...old, [id]: v }));
    setErrors((old) => ({ ...old, [id]: "" }));
  };
  useEffect(() => {
    if (result) heading.current?.focus();
  }, [result]);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(t);
  }, [busy]);
  function showErrors(next: Errors) {
    setErrors(next);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    setMessage("");
    setRetry(false);
    const number = (id: string) => {
      const v = values[id]?.trim();
      return v && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(v) ? Number(v) : undefined;
    };
    const body: Record<string, unknown> = {
      fullName: values.fullName || "",
      rollNumber: values.rollNumber || "",
    };
    for (const n of levels) {
      const id = `class${n}Percentage`;
      body[id] = number(id);
    }
    for (const d of degrees) {
      body[d + "Completed"] = completed[d];
      if (completed[d]) {
        body[d + "CGPA"] = number(d + "CGPA");
        body[d + "CGPAScale"] =
          values[d + "Select"] === "other"
            ? number(d + "CGPAScale")
            : Number(values[d + "Select"] || 10);
      }
    }
    const parsed = submission.safeParse(body);
    if (!parsed.success) {
      showErrors(
        Object.fromEntries(
          parsed.error.issues.map((i) => [i.path[0], i.message]),
        ),
      );
      setMessage("Review the highlighted fields below.");
      return;
    }
    sending.current = true;
    setBusy(true);
    setSlow(false);
    setErrors({});
    try {
      const decision = await submit(parsed.data, key.current);
      if (decision.canProceedToStage2) localStorage.setItem(accessKey, key.current);
      else {localStorage.removeItem(accessKey);sessionStorage.removeItem(accessKey);}
      setResult(decision);
    } catch (err) {
      setRetry(true);
      setMessage(
        err instanceof SubmissionError
          ? err.message
          : "Could not reach the screening service. Your entries are preserved. Please retry.",
      );
      if (err instanceof SubmissionError) showErrors(err.fields);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function field(
    id: string,
    label: string,
    placeholder: string,
    percentage = false,
    numeric = false,
  ) {
    return (
      <Field
        key={id}
        {...{ id, label, placeholder, percentage, numeric }}
        value={values[id] || ""}
        change={(v) => update(id, v)}
        error={errors[id]}
      />
    );
  }
  function degree(d: Degree) {
    const ug = d === "undergraduate",
      id = d + "Completed",
      scale = d + "CGPAScale",
      custom = values[d + "Select"] === "other";
    return (
      <FormSection
        letter={ug ? "C" : "D"}
        title={
          ug ? "Undergraduate Qualifications" : "Postgraduate Qualifications"
        }
      >
        <label className="check">
          <input
            id={id}
            type="checkbox"
            checked={completed[d]}
            aria-expanded={completed[d]}
            aria-invalid={!!errors[id]}
            aria-describedby={errors[id] ? id + "-error" : undefined}
            onChange={(e) => {
              setCompleted({ ...completed, [d]: e.target.checked });
              setErrors({});
            }}
          />
          {ug
            ? "Have you completed your undergraduate degree? (Required)"
            : "Have you completed your MBA?"}
        </label>
        {errors[id] && (
          <small className="error" id={id + "-error"}>
            {errors[id]}
          </small>
        )}
        {completed[d] && (
          <div className="degree-fields grid gap-4 sm:grid-cols-2">
            {field(
              d + "CGPA",
              ug ? "Undergraduate CGPA" : "MBA CGPA",
              "Enter CGPA",
              false,
              true,
            )}
            <div className="field">
              <label htmlFor={d + "Select"}>
                Maximum grading scale <em>*</em>
              </label>
              <select
                id={d + "Select"}
                value={values[d + "Select"] || "10"}
                onChange={(e) => update(d + "Select", e.target.value)}
              >
                {["4", "5", "7", "10"].map((n) => (
                  <option key={n} value={n}>
                    {n}-point scale
                  </option>
                ))}
                <option value="other">Other scale</option>
              </select>
            </div>
            {custom &&
              field(
                scale,
                "Custom scale maximum",
                "Enter a positive number",
                false,
                true,
              )}
          </div>
        )}
      </FormSection>
    );
  }
  return (
    <div className="layout">
      <StageProgressIndicator complete={!!result?.canProceedToStage2} />
      <main>
        <Breadcrumb />
        {result ? (
          <div className="result sheet">
            {result.canProceedToStage2 ? <CheckCircle2 size={32} /> : <ClipboardList size={32} />}
            <h2 tabIndex={-1} ref={heading}>
              {result.academicEligibility === "ineligible"
                ? "Eligibility Requirements Not Met"
                : result.academicEligibility === "eligible"
                  ? "You are eligible for Stage 2"
                  : "Stage 1 Completed"}
            </h2>
            {result.screeningMode === "prototype" && result.canProceedToStage2 && (
              <>
                <p>
                  Your academic information has been successfully submitted. You
                  may proceed to the next stage of the prototype assessment.
                </p>
                <Notice>
                  Prototype validation is complete. Academic eligibility has not
                  been evaluated.
                </Notice>
              </>
            )}
            {result.academicEligibility === "ineligible" && <p>You must meet each minimum to proceed to Stage 2.</p>}
            {result.eligibilityReasons.length > 0 && (
              <ul>
                {result.eligibilityReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            {result.canProceedToStage2 ? (
              <Link className="primary" to="/stage-2">
                Proceed to Stage 2
              </Link>
            ) : (
              <button
                className="primary"
                onClick={() => {
                  setResult(undefined);
                  requestAnimationFrame(() =>
                    document.getElementById("fullName")?.focus(),
                  );
                }}
              >
                Correct academic details
              </button>
            )}
          </div>
        ) : (
          <>
            <h2>Stage 1: Eligibility Screening</h2>
            <p className="intro">
              Please enter your personal and academic details to determine your
              eligibility for the next stage of the assessment.
            </p>
            <section className="requirements" aria-label="Stage 2 entry requirements">
              <strong>Minimum marks required for Stage 2</strong>
              {criteria?.length ? <ul>{criteria.map(line => <li key={line}>{line}</li>)}</ul> : <p>{criteria ? "The requirements could not be loaded. Refresh to retry." : "Loading requirements…"}</p>}
            </section>
            <form className="sheet" onSubmit={send} noValidate>
              <div className="sheet-title">
                <span>
                  <ClipboardList size={19} />
                  Student information
                </span>
                <small>
                  <em>*</em> Required fields
                </small>
              </div>
              <fieldset disabled={busy}>
                <FormSection letter="A" title="Personal Details">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {field("fullName", "Full Name", "Enter your full name")}
                    {field(
                      "rollNumber",
                      "Roll Number",
                      "Enter your roll number",
                    )}
                  </div>
                </FormSection>
                <FormSection letter="B" title="School Academic Qualifications">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {levels.map((n) =>
                      field(
                        `class${n}Percentage`,
                        `Class ${n} marks`,
                        "0.00",
                        true,
                      ),
                    )}
                  </div>
                </FormSection>
                {degree("undergraduate")}
                {degree("mba")}
              </fieldset>
              <div className="actions">
                <Notice>
                  Academic details are collected for preliminary screening.
                </Notice>
                <button className="primary" disabled={busy}>
                  <ListChecks size={18} />
                  {busy
                    ? "Submitting…"
                    : retry
                      ? "Retry submission"
                      : "Check Eligibility"}
                </button>
              </div>
              {busy && (
                <p role="status" className="feedback">
                  {slow
                    ? "The service may be starting up. Keep this page open."
                    : "Submitting your details…"}
                </p>
              )}
              {message && (
                <p role="alert" className="feedback error">
                  {message}
                </p>
              )}
            </form>
          </>
        )}
      </main>
    </div>
  );
}
function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}
export default function App() {
  return (
    <BrowserRouter>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<><InstitutionalHeader/><Stage1/></>} />
        <Route path="/stage-2/*" element={<Exam />} /><Route path="/stage3" element={<Stage3 />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
