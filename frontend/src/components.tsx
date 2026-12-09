import type { ReactNode } from "react";
import {
  BookOpen,
  Check,
  ClipboardList,
  Info,
  Layers3,
  LockKeyhole,
} from "lucide-react";
import { college } from "@bfsi/validation";
export function InstitutionalHeader() {
  return (
    <header className="mast">
      <div className="mast-inner">
        <img src="/assets/college-logo.png" alt="College crest" />
        <div>
          <h1>Kunal Sir's Educational Platform</h1>
          <p>{college}</p>
        </div>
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
        {["Eligibility Screening", "Assessment", "Further Screening"].map(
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
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  change: (s: string) => void;
  error?: string;
  percentage?: boolean;
  numeric?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} <em>*</em>
      </label>
      <div className={"input-wrap " + (error ? "invalid" : "")}>
        <input
          id={id}
          required
          autoComplete="off"
          inputMode={percentage || numeric ? "decimal" : "text"}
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
