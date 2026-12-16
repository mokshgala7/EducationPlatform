import type { ProctoredStage, ProctoringCounts, ProctoringEventInput, ProctoringStatus } from "@bfsi/validation";
import { apiUrl, assessmentKey, studentHeaders } from "../api";

export class ProctoringError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function proctoringRequest<T>(path: string, method = "GET", body?: object): Promise<T> {
  const token = await assessmentKey();
  if (!token) throw new ProctoringError(403, "Complete Stage 1 first.");
  const response = await fetch(apiUrl("/proctoring" + path), {
    method,
    headers: studentHeaders(token, !!body),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ProctoringError(response.status, data?.message || "The proctoring service is unavailable.");
  return data as T;
}

export const getStatus = (stage: ProctoredStage, attemptId?: string) =>
  proctoringRequest<ProctoringStatus>(`/status?stage=${stage}${attemptId ? "&attemptId=" + encodeURIComponent(attemptId) : ""}`);

if (typeof window !== "undefined") window.addEventListener("online", () => flushEvents());

/* ---------- Activity events ---------- */

const eventKey = "bfsi-proctoring-events";
type CountListener = (stage: ProctoredStage | "all", counts: ProctoringCounts) => void;
const countListeners = new Set<CountListener>();
/** Server-confirmed counts for one stage, or for all stages ("all"). */
export function onCounts(listener: CountListener) {
  countListeners.add(listener);
  return () => void countListeners.delete(listener);
}
/** True while activity events are still waiting to reach the server. */
export const hasPendingEvents = () => pendingEvents().length > 0;
const pendingEvents = (): ProctoringEventInput[] => {
  try {
    return JSON.parse(localStorage.getItem(eventKey) || "[]");
  } catch {
    return [];
  }
};
/** Events are kept in localStorage until the server confirms them, so refreshes and outages lose nothing. */
export function logEvent(event: ProctoringEventInput) {
  const events = pendingEvents();
  const index = events.findIndex(e => e.id === event.id);
  if (index >= 0) events[index] = { ...events[index], ...event };
  else events.push(event);
  localStorage.setItem(eventKey, JSON.stringify(events.slice(-500)));
  flushEvents();
}
let flushing = false;
export function flushEvents() {
  if (flushing) return;
  const batch = pendingEvents().slice(0, 50);
  if (!batch.length) return;
  flushing = true;
  proctoringRequest<{ counts: Partial<Record<ProctoredStage, ProctoringCounts>>; totals: ProctoringCounts }>("/events", "POST", { sentAt: Date.now(), events: batch })
    .then(result => {
      const sent = new Map(batch.map(e => [e.id, JSON.stringify(e)]));
      // Keep any event that changed (for example, gained an end time) while this batch was in flight.
      localStorage.setItem(eventKey, JSON.stringify(pendingEvents().filter(e => sent.get(e.id) !== JSON.stringify(e))));
      for (const [stage, counts] of Object.entries(result.counts))
        countListeners.forEach(l => l(Number(stage) as ProctoredStage, counts!));
      if (result.totals) countListeners.forEach(l => l("all", result.totals));
      flushing = false;
      if (pendingEvents().length) flushEvents();
    }, error => {
      flushing = false;
      if (error instanceof ProctoringError && error.status === 422) {
        // A malformed event can never be accepted; discard the batch so later events still send.
        const ids = new Set(batch.map(e => e.id));
        localStorage.setItem(eventKey, JSON.stringify(pendingEvents().filter(e => !ids.has(e.id))));
      }
    });
}
if (typeof window !== "undefined") {
  window.setInterval(() => flushEvents(), 5_000);
}
