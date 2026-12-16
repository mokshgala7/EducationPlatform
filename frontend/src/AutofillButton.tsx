import { useEffect, useState } from "react";
import { apiUrl, testerKey } from "./api";

export interface TesterSettings {
  testingMode: boolean;
  tester: boolean;
  /** Temporary: the "Fill random answers" button for everyone. */
  randomFill: boolean;
}
/** Asks the server whether this tab holds a valid tester key while testing mode is on. */
export function useTesterSettings() {
  const [settings, setSettings] = useState<TesterSettings>({ testingMode: false, tester: false, randomFill: false });
  useEffect(() => {
    const controller = new AbortController();
    const key = testerKey();
    void (async () => {
      const response = await fetch(apiUrl("/prototype/settings"), {
        signal: controller.signal, headers: key ? { "Tester-Key": key } : {},
      });
      if (response.ok) {
        const data = await response.json();
        setSettings({ testingMode: data.testingMode === true, tester: data.tester === true, randomFill: data.randomFill === true });
      }
    })().catch(() => {});
    return () => controller.abort();
  }, []);
  return settings;
}

/**
 * Temporary testing aid, shown only to authorised testers. Each mode is one button, e.g. all correct or unanswered.
 * Set TESTING_MODE=false on the server to remove every aid without changing the assessments.
 */
export function AutofillButton({ disabled, onFill, modes = [{ value: "sample", label: "Autofill sample data" }] }: {
  disabled?: boolean;
  onFill: (mode: string) => boolean | Promise<boolean | undefined>;
  modes?: { value: string; label: string }[];
}) {
  const { tester } = useTesterSettings();
  const [filled, setFilled] = useState("");
  if (!tester) return null;
  return <span className="prototype-fill">
    {modes.map(mode => (
      <button key={mode.value} type="button" className="back-to-home" disabled={disabled} onClick={async () => {
        setFilled("");
        if (await onFill(mode.value)) setFilled(mode.label + " complete");
      }}>{mode.label}</button>
    ))}
    <small role="status">{filled}</small>
  </span>;
}

/**
 * TEMPORARY testing aid for everyone: fills every question with a random answer (no answer key involved).
 * Turned off on the server with RANDOM_FILL=off; remove this component and its three uses to delete it entirely.
 */
export function RandomFillButton({ disabled, onFill }: { disabled?: boolean; onFill: () => boolean | Promise<boolean | undefined> }) {
  const { randomFill } = useTesterSettings();
  const [done, setDone] = useState("");
  if (!randomFill) return null;
  return <span className="prototype-fill">
    <button type="button" className="back-to-home" disabled={disabled} onClick={async () => {
      setDone("");
      if (await onFill()) setDone("Random answers filled");
    }}>Fill random answers</button>
    <small role="status">{done}</small>
  </span>;
}
