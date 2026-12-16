import { useEffect, useState } from "react";
import { useApprovedRetry } from "./RetryRequest";
import type { SetId } from "@bfsi/validation";
import { checkAccessCode } from "../api";
import { useTesterSettings } from "../AutofillButton";

export type StartChoice = { code?: string; setId?: SetId; retry?: boolean };

/**
 * "Enter Assessment Code" for Stages 2 and 3. The code decides the questions on the server; students never see
 * or choose a question set. The stage's Start Assessment button checks the code. Authorised testers may pick a set.
 */
export function AccessCodeEntry({ stage, disabled, error, onReady }: {
  stage: 2 | 3;
  disabled?: boolean;
  error?: string;
  onReady: (choice: StartChoice | undefined) => void;
}) {
  const [code, setCode] = useState("");
  const [testSet, setTestSet] = useState<SetId>();
  const { tester } = useTesterSettings();
  const retry = useApprovedRetry(stage);
  useEffect(() => { if (retry) onReady({ retry: true }); }, [retry]); // eslint-disable-line react-hooks/exhaustive-deps
  if (retry) return (
    <section className="access-code" aria-label="Assessment code">
      <p role="status"><strong>Your request for another attempt was approved.</strong> Start when ready; no new code is needed.</p>
    </section>
  );
  return (
    <section className="access-code" aria-label="Assessment code">
      <label htmlFor={`code-${stage}`}>Enter Assessment Code</label>
      <div className="access-code-row">
        <input id={`code-${stage}`} value={code} autoComplete="off" spellCheck={false} maxLength={12}
          placeholder="XXXX-XXXX" disabled={disabled} aria-invalid={!!error} aria-describedby={error ? `code-${stage}-error` : undefined}
          onChange={e => {
            const next = e.target.value.toUpperCase();
            setCode(next);
            setTestSet(undefined);
            onReady(next.replace(/[^A-Z0-9]/g, "").length >= 8 ? { code: next } : undefined);
          }} />
      </div>
      {error && <p role="alert" className="error" id={`code-${stage}-error`}>{error}</p>}
      {tester && (
        <fieldset className="set-picker tester-only">
          <legend>Tester: start without a code</legend>
          <div>
            {(["A", "B", "C"] as const).map(s => (
              <label key={s}>
                <input type="radio" name={`tester-set-${stage}`} checked={testSet === s}
                  onChange={() => { setTestSet(s); setCode(""); onReady({ setId: s }); }} /> SET {s}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </section>
  );
}

/** Checks a student's code before the start confirmation; returns an error message, or "" when the code is valid. */
export async function codeProblem(stage: 2 | 3, choice: StartChoice | undefined) {
  if (!choice?.code) return choice?.setId || choice?.retry ? "" : "Enter your assessment code.";
  try {
    await checkAccessCode(stage, choice.code);
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : "Could not check the code.";
  }
}

/** Shown before every submission when questions remain unanswered. Submission is never blocked. */
export const unansweredMessage = (count: number) =>
  `You have ${count} unanswered question${count === 1 ? "" : "s"}. Would you like to submit anyway?`;
