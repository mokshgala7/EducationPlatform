import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ClipboardList,
  Info,
  Layers3,
  LockKeyhole,
} from "lucide-react";
import { college } from "@bfsi/validation";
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
        <img src="/assets/college-logo.png" alt="College crest" />
        <div>
          <h1><Link to={entryPath}>Kunal Sir's Educational Platform</Link></h1>
          <p>{college}</p>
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
      <Link to={entryPath}>Assessment portal</Link>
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
