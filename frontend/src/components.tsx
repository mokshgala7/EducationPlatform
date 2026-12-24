import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { apiUrl, assessmentKey } from "./api";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ClipboardList,
  Info,
  Layers3,
  LockKeyhole,
} from "lucide-react";
type HomeAction = { disabled?: boolean; beforeLeave?: () => boolean | Promise<boolean> };

/** The student entry page: assessment overview and the Stage 1 button. */
export const entryPath = "/assessment-start-educational-assesment";

export function BackToHome({ disabled, beforeLeave }: HomeAction = {}) {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);

  async function goHome() {
    if (!beforeLeave) {
      navigate(entryPath);
      return;
    }
    setLeaving(true);
    try {
      if (await beforeLeave()) navigate(entryPath);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <button type="button" className="back-to-home" disabled={disabled || leaving} onClick={() => void goHome()}>
      <ArrowLeft size={16} aria-hidden="true" />
      Back to Home
    </button>
  );
}

export function InstitutionalHeader({ home }: { home?: boolean | HomeAction } = {}) {
  return (
    <header className="mast">
      <div className="mast-inner">
        <img src="/assets/beyondsure-logo.webp" width={402} height={89} alt="BeyondSure" />
        <div>
          <h1>Educational Assessment</h1>
        </div>
        {home && <BackToHome {...(home === true ? {} : home)} />}
      </div>
    </header>
  );
}
export function StageProgressIndicator({ complete = false, second = false }) {
  return (
    <aside>
      <div className="rail-heading">
        <Layers3 size={17} />
        Screening stages
      </div>
      <ol className="steps">
        {["Enrollment", "Assessment", "Further Screening", "Personality, Behavioural & Career Assessment"].map(
          (name, i) => {
            const active = second ? i === 1 : i === 0;
            return (
              <li
                key={name}
                aria-current={active ? "step" : undefined}
                className={active ? "active" : ""}
              >
                <span
                  className={"step-num " + (complete && i === 0 ? "done" : "")}
                >
                  {complete && i === 0 ? <Check size={16} /> : i + 1}
                </span>
                <div>
                  <small>STAGE {i + 1}</small>
                  <strong>{name}</strong>
                </div>
                {!active && !(complete && i === 0) && (
                  <LockKeyhole size={13} className="lock" />
                )}
              </li>
            );
          },
        )}
      </ol>
      <div className="rail-note">
        <BookOpen size={18} />
        <h3>Prototype assessment</h3>
        <p>Use fictional student details when completing this screening.</p>
      </div>
    </aside>
  );
}
export function FormSection({
  letter,
  title,
  children,
}: {
  letter: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="form-section" aria-labelledby={"section-" + letter}>
      <div className="section-head">
        <span>{letter}</span>
        <h3 id={"section-" + letter}>{title}</h3>
      </div>
      {children}
    </section>
  );
}
export function Field({
  id,
  label,
  value,
  change,
  error,
  percentage = false,
  numeric = false,
  required = true,
  placeholder,
  type = "text",
  autoComplete = "off",
  max,
}: {
  id: string;
  label: string;
  value: string;
  change: (s: string) => void;
  error?: string;
  percentage?: boolean;
  numeric?: boolean;
  required?: boolean;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "date";
  autoComplete?: string;
  max?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} {required && <em>*</em>}
      </label>
      <div className={"input-wrap " + (error ? "invalid" : "")}>
        <input
          id={id}
          required={required}
          type={type}
          max={max}
          autoComplete={autoComplete}
          inputMode={percentage || numeric ? "decimal" : type === "tel" ? "tel" : type === "email" ? "email" : "text"}
          value={value}
          placeholder={placeholder}
          onChange={(e) => change(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? id + "-error" : undefined}
        />
        {percentage && <span>%</span>}
      </div>
      {error && (
        <small id={id + "-error"} className="error">
          {error}
        </small>
      )}
    </div>
  );
}
export function Breadcrumb({ stage = 1 }) {
  return (
    <div className="crumb">
      <ClipboardList size={15} />
      <span>Assessment portal</span>
      <b>/</b>Stage {stage}
    </div>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="notice">
      <Info size={16} />
      <span>{children}</span>
    </div>
  );
}
export function SelectField({ id, label, value, change, error, options }: {
  id: string;
  label: string;
  value: string;
  change: (s: string) => void;
  error?: string;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} <em>*</em>
      </label>
      <div className={"input-wrap " + (error ? "invalid" : "")}>
        <select id={id} required value={value} onChange={(e) => change(e.target.value)}
          aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}>
          <option value="">Select…</option>
          {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      </div>
      {error && (
        <small id={id + "-error"} className="error">
          {error}
        </small>
      )}
    </div>
  );
}

/** Where each student stage lives. */
const stagePaths = { 2: "/stage-2", 3: "/stage3", 4: "/stage-4", done: "/results" } as const;
type Allowed = 1 | 2 | 3 | 4 | "done" | "any";

/**
 * Keeps a student on the stage they are up to: no opening a later stage before finishing the earlier ones, and no
 * going back to the home page, Stage 1 or an earlier stage once the assessment has started (the browser's Back
 * button lands here and is sent straight back). The server enforces the same order; this only redirects.
 * `stage` is the page's own stage; "landing" pages (home and entry) only redirect students who have started.
 */
export function StageGuard({ stage, children }: { stage: 1 | 2 | 3 | 4 | "done" | "landing"; children: ReactNode }) {
  const navigate = useNavigate();
  // Checked once when the page opens. Moving within a stage (e.g. to its review page) or submitting it must not
  // re-run the check, or a just-submitted stage would jump straight to the next one.
  const go = useRef(navigate);
  go.current = navigate;
  // The stage the server has confirmed. A page is shown only once its own stage is confirmed, so arriving from
  // another stage (the Back button, a typed address) never shows it first.
  const [ready, setReady] = useState<typeof stage | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let live = true, timer = 0;
    const navigate = go.current;
    setWaiting(false);
    const check = async () => {
      const key = await assessmentKey().catch(() => null);
      const response = await fetch(apiUrl("/progress"), {
        headers: key ? { "Idempotency-Key": key } : {}, signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error("The progress check is unavailable.");
      const allowed: Allowed = (await response.json()).stage;
      if (!live) return;
      if (allowed === "any" || allowed === stage) return setReady(stage);
      if (stage === "landing") {
        // Home and the entry page stay open to anyone who has not started (or has finished).
        if (allowed === 1 || allowed === "done") return setReady(stage);
        return navigate(stagePaths[allowed], { replace: true });
      }
      navigate(allowed === 1 ? entryPath : stagePaths[allowed], { replace: true });
    };
    const run = () => void check().catch(() => {
      if (!live) return;
      // Home, the entry page and registration stay usable when the check fails. Stages 2 to 4 and the results
      // never open until the server has confirmed the student is up to them: the check is tried again instead.
      if (stage === "landing" || stage === 1) return setReady(stage);
      setWaiting(true);
      timer = window.setTimeout(run, 3000);
    });
    run();
    return () => { live = false; window.clearTimeout(timer); };
  }, [stage]);
  return ready === stage ? <>{children}</> : (
    <p className="loading" role="status">
      {waiting ? "Checking your progress… Please check your internet connection." : "Loading…"}
    </p>
  );
}
