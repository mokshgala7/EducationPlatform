import { useEffect, useState } from "react";
import { apiUrl } from "./api";

export function AutofillButton({ disabled, onFill }: {
  disabled?: boolean;
  onFill: () => boolean | Promise<boolean | undefined>;
}) {
  const [enabled, setEnabled] = useState(false);
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const response = await fetch(apiUrl("/prototype/settings"), { signal: controller.signal });
      if (response.ok) setEnabled((await response.json()).autofill === true);
    })().catch(() => {});
    return () => controller.abort();
  }, []);
  if (!enabled) return null;
  return <span className="prototype-fill">
    <button type="button" className="back-to-home" disabled={disabled} onClick={async () => {
      setFilled(false);
      if (await onFill()) setFilled(true);
    }}>Autofill sample data</button>
    <small role="status">{filled && "Autofill complete"}</small>
  </span>;
}
