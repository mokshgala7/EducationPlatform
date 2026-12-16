import { useState } from "react";
import type { CodeCheck, SetId } from "@bfsi/validation";
import { checkAccessCode } from "../api";
import { useTesterSettings } from "../AutofillButton";

export type StartChoice = { code?: string; setId?: SetId; label: string };

/**
 * "Enter Assessment Code" step for Stages 2 and 3. The code fixes the question set; students cannot choose it.
 * Authorised testers may instead pick a set directly.
 */
export function AccessCodeEntry({ stage, disabled, onReady }: {
  stage: 2 | 3;
  disabled?: boolean;
  onReady: (choice: StartChoice | undefined) => void;
}) {
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState<CodeCheck>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testSet, setTestSet] = useState<SetId>();
  const { tester } = useTesterSettings();
  async function check(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setChecked(undefined);
    onReady(undefined);
    try {
      const result = await checkAccessCode(stage, code);
      setChecked(result);
      setTestSet(undefined);
      onReady({ code, label: "Set " + result.setId });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check the code.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="access-code" aria-label="Assessment code">
      <form onSubmit={check}>
        <label htmlFor={`code-${stage}`}>Enter Assessment Code</label>
        <div className="access-code-row">
          <input id={`code-${stage}`} value={code} autoComplete="off" spellCheck={false} maxLength={12}
            placeholder="XXXX-XXXX" disabled={disabled}
            onChange={e => { setCode(e.target.value.toUpperCase()); setChecked(undefined); setError(""); onReady(undefined); }} />
          <button className="dark-btn" disabled={disabled || busy || code.replace(/[^A-Za-z0-9]/g, "").length < 8}>
            {busy ? "Checking…" : "Check code"}
          </button>
        </div>
      </form>
      {checked && <p role="status">Code accepted · Set {checked.setId} · valid until {new Date(checked.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {tester && (
        <fieldset className="set-picker tester-only">
          <legend>Tester: start without a code</legend>
          <div>
            {(["A", "B", "C"] as const).map(s => (
              <label key={s}>
                <input type="radio" name={`tester-set-${stage}`} checked={testSet === s}
                  onChange={() => { setTestSet(s); setChecked(undefined); onReady({ setId: s, label: "Set " + s }); }} /> SET {s}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </section>
  );
}

/** Shown before every submission when questions remain unanswered. Submission is never blocked. */
export const unansweredMessage = (count: number) =>
  `You have ${count} unanswered question${count === 1 ? "" : "s"}. Would you like to submit anyway?`;
