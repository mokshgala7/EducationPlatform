import { useEffect, useState } from "react";
import { apiUrl, testerKey } from "./api";

export interface TesterSettings {
  testingMode: boolean;
  tester: boolean;
}
/** Asks the server whether this tab holds a valid tester key while testing mode is on. */
export function useTesterSettings() {
  const [settings, setSettings] = useState<TesterSettings>({ testingMode: false, tester: false });
  useEffect(() => {
    const controller = new AbortController();
    const key = testerKey();
    void (async () => {
      const response = await fetch(apiUrl("/prototype/settings"), {
        signal: controller.signal, headers: key ? { "Tester-Key": key } : {},
      });
      if (response.ok) {
        const data = await response.json();
        setSettings({ testingMode: data.testingMode === true, tester: data.tester === true });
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
