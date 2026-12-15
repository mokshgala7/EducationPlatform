import { AutofillButton } from "./AutofillButton";
import Stage4 from "./assessment/Stage4";
import Stage3 from "./assessment/Stage3";
import Exam from "./assessment/Exam";
import EnrollmentReviewPage from "./assessment/EnrollmentReview";
import Admin from "./admin/Admin";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { ClipboardList, ListChecks } from "lucide-react";
import { academicDiscountBands, submission } from "@bfsi/validation";
import { accessKey, submit, SubmissionError, type Errors } from "./api";
import {
  Breadcrumb,
  Field,
  FormSection,
  InstitutionalHeader,
  StageProgressIndicator,
} from "./components";

type Degree = "undergraduate" | "mba";
const levels = [10, 12] as const;
const degrees: Degree[] = ["undergraduate", "mba"];
function numericValue(value?: string) {
  const input = value?.trim();
  return input && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(input) ? Number(input) : undefined;
}
function Home() {
  const stages = [
    ["/stage-1", "Enrollment"],
    ["/stage-2", "Aptitude Assessment"],
    ["/stage3", "Applied Financial Learning Assessment"],
    ["/stage-4", "Personality, Behavioural & Career Assessment"],
  ];

  return (
    <>
      <InstitutionalHeader />
      <main className="stage-home">
        <h2>BFSI Assessment Portal</h2>
        <p className="intro">Choose a stage to open or resume.</p>
        <nav aria-label="Assessment stages" className="stage-links">
          {stages.map(([path, name], index) => (
            <Link className="sheet stage-link" key={path} to={path}>
              <strong>Stage {index + 1}</strong>
              <span>{name}</span>
            </Link>
          ))}
        </nav>
        <p><Link className="enrollment-review-link" to="/admin">Administrator dashboard</Link></p>
      </main>
    </>
  );
}
function DiscountBrackets() {
  return (
    <section className="requirements discount-brackets" aria-labelledby="discount-brackets">
      <h3 id="discount-brackets">Academic discount brackets</h3>
      <p>The average uses Class 10 marks, Class 12 marks and graduation CGPA converted to a percentage.</p>
      <dl>
        {academicDiscountBands.map(band => (
          <div key={band.minimum}>
            <dt>{band.label}</dt>
            <dd>{band.rate ? `${band.rate}% discount` : "No discount"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
type Stage1Draft = {
  values: Record<string, string>;
  completed: Record<Degree, boolean>;
  submitted?: boolean;
  key?: string;
  busy: boolean;
};

function Stage1({ draft, setDraft }: {
  draft: Stage1Draft;
  setDraft: Dispatch<SetStateAction<Stage1Draft>>;
}) {
  const { values, completed, busy } = draft;
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Errors>({}),
    [message, setMessage] = useState(""),
    [slow, setSlow] = useState(false);
  const [retry, setRetry] = useState(false);
  const sending = useRef(false);
  const update = (id: string, v: string) => {
    setDraft(old => ({ ...old, key: old.submitted ? undefined : old.key,
      submitted: false, values: { ...old.values, [id]: v } }));
    setErrors((old) => ({ ...old, [id]: "" }));
  };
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
    if (busy || sending.current) return;
    setMessage("");
    setRetry(false);
    const number = (id: string) => numericValue(values[id]);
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
    const key = draft.key ?? crypto.randomUUID();
    sending.current = true;
    setDraft(old => ({ ...old, key, busy: true }));
    setSlow(false);
    setErrors({});
    try {
      await submit(parsed.data, key);
      localStorage.setItem(accessKey, key);
      sessionStorage.setItem(accessKey, key);
      setDraft(old => ({ ...old, submitted: true }));
      navigate("/stage-2");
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
      setDraft(old => ({ ...old, busy: false }));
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
              const checked = e.target.checked;
              setDraft(old => ({ ...old, key: old.submitted ? undefined : old.key,
                submitted: false, completed: { ...old.completed, [d]: checked } }));
              setErrors({});
            }}
          />
          {ug
            ? "Have you completed your undergraduate degree?"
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
      <StageProgressIndicator complete={!!draft.submitted} />
      <main>
        <Breadcrumb />
        <h2>Stage 1: Enrollment</h2>
        <p className="intro">Enter your personal and academic details to continue to Stage 2.</p>
        <AutofillButton disabled={busy || draft.submitted} onFill={() => {
          const samples: Record<string, string> = {
            fullName: "Demo Student", rollNumber: "TEST-" + crypto.randomUUID().slice(0, 12),
            class10Percentage: "84", class12Percentage: "88",
          };
          for (const degree of degrees.filter(d => completed[d])) {
            const scale = values[degree + "Select"] === "other"
              ? values[degree + "CGPAScale"] || "10" : values[degree + "Select"] || "10";
            samples[degree + "CGPAScale"] = scale;
            samples[degree + "CGPA"] = String(Math.round(Number(scale) * 85) / 100);
          }
          setDraft(old => ({ ...old, values: { ...old.values, ...Object.fromEntries(
            Object.entries(samples).filter(([id]) => !old.values[id]?.trim())
          ) } }));
          setErrors({});
          setMessage("");
          return true;
        }} />
        <DiscountBrackets />
        <p className="enrollment-review-link"><Link to="/stage-1/review">Developer review</Link></p>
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
            <button className="primary" disabled={busy}>
              <ListChecks size={18} />
              {busy
                ? "Submitting…"
                : retry
                  ? "Retry submission"
                  : "Go to Stage 2"}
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
  const [stage1, setStage1] = useState<Stage1Draft>({
    values: {}, completed: { undergraduate: false, mba: false }, busy: false,
  });
  return (
    <BrowserRouter>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/stage-1" element={
          <><InstitutionalHeader home /><Stage1 draft={stage1} setDraft={setStage1} /></>
        } />
        <Route path="/stage-1/review" element={<EnrollmentReviewPage />} />
        <Route path="/stage-2/*" element={<Exam />} /><Route path="/stage3" element={<Stage3 />} />
        <Route path="/stage-3" element={<Navigate to="/stage3" replace />} />
        <Route path="/stage-4/*" element={<Stage4 />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
