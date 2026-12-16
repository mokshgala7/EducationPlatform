import { AutofillButton } from "./AutofillButton";
import Stage4 from "./assessment/Stage4";
import Stage3 from "./assessment/Stage3";
import Exam from "./assessment/Exam";
import Portal from "./admin/Portal";
import { AssessmentStart, Home } from "./site/Site";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { ClipboardList, ListChecks } from "lucide-react";
import { ageOn, degreeOptions, genders, statusOptions, submission } from "@bfsi/validation";
import { accessKey, submit, SubmissionError, type Errors } from "./api";
import {
  Field,
  FormSection,
  InstitutionalHeader,
  entryPath,
  SelectField,
  StageGuard,
} from "./components";
import Results from "./assessment/Results";

type Degree = "undergraduate" | "mba";
const levels = [10, 12] as const;
const degrees: Degree[] = ["undergraduate", "mba"];
function numericValue(value?: string) {
  const input = value?.trim();
  return input && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(input) ? Number(input) : undefined;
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
    for (const id of ["dateOfBirth", "gender", "email", "mobile", "city", "state", "institution", "degree", "specialisation", "currentStatus"])
      body[id] = values[id]?.trim() || undefined;
    if (values.degree === "Other") body.degreeOther = values.degreeOther?.trim() || undefined;
    body.graduationYear = values.graduationYear?.trim() ? Number(values.graduationYear) : undefined;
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
        letter={ug ? "E" : "F"}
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
  const age = values.dateOfBirth ? ageOn(values.dateOfBirth) : undefined;
  function select(id: string, label: string, options: readonly (readonly [string, string])[]) {
    return <SelectField key={id} id={id} label={label} options={options} value={values[id] || ""}
      change={(v) => update(id, v)} error={errors[id]} />;
  }
  return (
    <div className="layout single">
      <main>
        <h2>Student Registration</h2>
        <p className="intro">Enter your details to begin the assessment. Registration is not timed or scored.</p>
        <AutofillButton disabled={busy || draft.submitted} onFill={() => {
          const unique = crypto.randomUUID().slice(0, 8);
          const samples: Record<string, string> = {
            fullName: "Demo Student", rollNumber: "TEST-" + crypto.randomUUID().slice(0, 12),
            class10Percentage: "84", class12Percentage: "88",
            dateOfBirth: "2004-06-15", gender: "prefer_not_to_say", email: `demo.${unique}@example.com`,
            mobile: "+91 9" + String(parseInt(unique, 16) % 1_000_000_000).padStart(9, "0"),
            city: "Mumbai", state: "Maharashtra", institution: "Demo College", degree: "BBA",
            specialisation: "Finance", graduationYear: "2026", currentStatus: "student",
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
                <Field id="dateOfBirth" label="Date of Birth" type="date"
                  value={values.dateOfBirth || ""} change={(v) => update("dateOfBirth", v)} error={errors.dateOfBirth} />
                <div className="field">
                  <label htmlFor="age">Age</label>
                  <div className="input-wrap">
                    <input id="age" readOnly tabIndex={-1} value={age === undefined ? "" : String(age)}
                      placeholder="Calculated from date of birth" aria-describedby="age-note" />
                  </div>
                  <small id="age-note" className="hint">Calculated automatically.</small>
                </div>
                {select("gender", "Gender", genders)}
              </div>
            </FormSection>
            <FormSection letter="B" title="Contact Details">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="email" label="Email" type="email" autoComplete="email" placeholder="name@example.com"
                  value={values.email || ""} change={(v) => update("email", v)} error={errors.email} />
                <Field id="mobile" label="Mobile Number" type="tel" autoComplete="tel" placeholder="+91 98765 43210"
                  value={values.mobile || ""} change={(v) => update("mobile", v)} error={errors.mobile} />
                {field("city", "City", "Enter your city")}
                {field("state", "State", "Enter your state")}
              </div>
            </FormSection>
            <FormSection letter="C" title="Education and Current Status">
              <div className="grid gap-4 sm:grid-cols-2">
                {field("institution", "College / University", "Enter your college or university")}
                {field("rollNumber", "Roll Number", "Enter your roll number")}
                {select("degree", "Degree", degreeOptions)}
                {values.degree === "Other" && field("degreeOther", "Degree Name", "Enter your degree")}
                {field("specialisation", "Specialisation", "e.g. Finance")}
                {field("graduationYear", "Graduation Year", "e.g. 2026", false, true)}
                {select("currentStatus", "Current Educational / Employment Status", statusOptions)}
              </div>
            </FormSection>
            <FormSection letter="D" title="School Academic Qualifications">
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
                  : "Register and continue"}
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
        <Route path="/" element={<StageGuard stage="landing"><Home /></StageGuard>} />
        <Route path={entryPath} element={<StageGuard stage="landing"><AssessmentStart /></StageGuard>} />
        <Route path="/stage-1" element={
          <StageGuard stage={1}><InstitutionalHeader /><Stage1 draft={stage1} setDraft={setStage1} /></StageGuard>
        } />
        <Route path="/results" element={<StageGuard stage="done"><Results /></StageGuard>} />
        <Route path="/stage-2/*" element={<StageGuard stage={2}><Exam /></StageGuard>} />
        <Route path="/stage3" element={<StageGuard stage={3}><Stage3 /></StageGuard>} />
        <Route path="/stage-3" element={<Navigate to="/stage3" replace />} />
        <Route path="/stage-4/*" element={<StageGuard stage={4}><Stage4 /></StageGuard>} />
        <Route path="/beyond-sure-admin-portal/*" element={<Portal />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
