import { useCallback, useEffect, useRef, useState } from "react";
import { proctoringNoticeVersion, type ProctoredStage, type ProctoringCounts, type ProctoringEventInput, type ProctoringStatus } from "@bfsi/validation";
import { flushEvents, getStatus, logEvent, onCounts, ProctoringError, proctoringRequest } from "./client";

export type CameraState = "off" | "requesting" | "live" | "lost" | "denied" | "unsupported";
export interface ProctorOptions {
  stage: ProctoredStage;
  /** The stage attempt being monitored; absent before the stage starts. */
  attemptId?: string;
  /** True while the stage is in progress (started, not submitted and not expired). */
  active: boolean;
  /** Local time (Date.now()) at which the stage timer ends, when the stage has a single timer. */
  deadline?: number;
}
type OpenEvent = { id: string; startedAt: number; cause: string };

const zero: ProctoringCounts = { tabSwitches: 0, awayMs: 0, cameraInterruptions: 0 };
const store = {
  get<T>(key: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  },
  set: (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value)),
  del: (key: string) => localStorage.removeItem(key),
};

/**
 * Camera preview and window-activity monitoring for one assessment stage.
 * The camera feed stays in this browser: it is shown as a preview and never recorded, uploaded or stored.
 * Monitoring never changes scores or ends a stage; it only logs activity for authorised review.
 */
export function useProctoring({ stage, attemptId, active, deadline }: ProctorOptions) {
  const [status, setStatus] = useState<ProctoringStatus>();
  const [statusError, setStatusError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [camera, setCamera] = useState<CameraState>("off");
  const [cameraMessage, setCameraMessage] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [counts, setCounts] = useState<ProctoringCounts>(zero);
  const countsRef = useRef(counts);
  countsRef.current = counts;
  const [warning, setWarning] = useState<{ durationMs: number; count: number } | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState("");

  const generation = useRef(0);
  const cleanupCamera = useRef<() => void>(() => {});
  const tracking = useRef({ attemptId, active });
  tracking.current = { attemptId, active };
  const requestingCamera = useRef(false);
  const enabled = !unavailable && status?.policy.enabled === true;
  const scope = attemptId ? `${stage}:${attemptId}` : null;

  useEffect(() => onCounts((s, c) => {
    if (s === stage) setCounts(prev => ({ ...c, tabSwitches: Math.max(c.tabSwitches, prev.tabSwitches) }));
  }), [stage]);
  useEffect(() => {
    let live = true, timer = 0;
    const load = () => getStatus(stage, attemptId).then(s => {
      if (!live) return;
      setStatus(s);
      setStatusError("");
      setCounts(c => ({ ...s.counts, tabSwitches: Math.max(s.counts.tabSwitches, c.tabSwitches) }));
    }, error => {
      if (!live) return;
      // An API without proctoring (404) leaves the assessment unchanged.
      if (error instanceof ProctoringError && error.status === 404) setUnavailable(true);
      else {
        setStatusError("Checking camera requirements… retrying.");
        timer = window.setTimeout(load, 5000);
      }
    });
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [stage, attemptId]);

  /* ---------- Camera (local preview only) ---------- */

  const cameraKey = (current?: string) => current ? `bfsi-proctoring-camera:${stage}:${current}` : null;
  const cameraLost = useCallback((cause: string, message: string) => {
    generation.current++;
    cleanupCamera.current();
    cleanupCamera.current = () => {};
    setStream(null);
    setCamera(cause === "permission_denied" ? "denied" : "lost");
    setCameraMessage(message);
    const { attemptId: current, active: running } = tracking.current;
    const key = cameraKey(current);
    if (running && current && key && !store.get(key)) {
      const event = { id: crypto.randomUUID(), stage, attemptId: current, kind: "camera" as const, cause, startedAt: Date.now() };
      store.set(key, event);
      logEvent(event);
      setCounts(c => ({ ...c, cameraInterruptions: c.cameraInterruptions + 1 }));
    }
  }, [stage]);

  const enableCamera = useCallback(async () => {
    const id = ++generation.current;
    cleanupCamera.current();
    cleanupCamera.current = () => {};
    setStream(null);
    setCameraMessage("");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCamera("unsupported");
      setCameraMessage("This browser cannot use a camera. Use a recent version of Chrome, Edge, Firefox or Safari on a laptop or desktop.");
      return false;
    }
    setCamera("requesting");
    requestingCamera.current = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 } },
      });
      if (id !== generation.current) {
        media.getTracks().forEach(t => t.stop());
        return false;
      }
      media.getAudioTracks().forEach(t => {
        t.stop();
        media.removeTrack(t);
      });
      const tracks = media.getVideoTracks();
      const healthy = () => tracks.some(t => t.enabled && !t.muted && t.readyState === "live");
      if (!healthy()) throw new ProctoringError(0, "The camera is not sending video.");
      let permission: PermissionStatus | undefined;
      const inspect = () => {
        if (id === generation.current && !healthy()) cameraLost("disconnected", "The camera stopped. Reconnect it to continue.");
      };
      tracks.forEach(t => {
        t.onended = inspect;
        t.onmute = () => window.setTimeout(inspect, 1500);
      });
      const interval = window.setInterval(inspect, 1000);
      navigator.permissions?.query({ name: "camera" as PermissionName }).then(p => {
        if (id !== generation.current) return;
        permission = p;
        p.onchange = () => {
          if (p.state === "denied" && id === generation.current)
            cameraLost("permission_revoked", "Camera permission was turned off. Allow camera access in your browser's site settings, then reconnect.");
        };
      }).catch(() => {});
      cleanupCamera.current = () => {
        window.clearInterval(interval);
        if (permission) permission.onchange = null;
        tracks.forEach(t => {
          t.onended = null;
          t.onmute = null;
        });
        media.getTracks().forEach(t => t.stop());
      };
      setStream(media);
      setCamera("live");
      const key = cameraKey(tracking.current.attemptId);
      const open = key ? store.get<ProctoringEventInput>(key) : null;
      if (key && open) {
        logEvent({ ...open, endedAt: Date.now() });
        store.del(key);
      }
      return true;
    } catch (error) {
      if (id !== generation.current) return false;
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
      cameraLost(denied ? "permission_denied" : "unavailable", denied
        ? "Camera access is blocked. Allow camera access in your browser's site settings, then try again."
        : error instanceof DOMException && error.name === "NotFoundError"
          ? "No camera was found. Connect a camera and try again."
          : "The camera could not start. Close other apps using it and try again.");
      return false;
    } finally {
      requestingCamera.current = false;
    }
  }, [cameraLost, stage]);

  const stopCamera = useCallback(() => {
    generation.current++;
    cleanupCamera.current();
    cleanupCamera.current = () => {};
    setStream(null);
    setCamera("off");
  }, []);
  useEffect(() => () => {
    generation.current++;
    cleanupCamera.current();
  }, []);

  /* ---------- Consent ---------- */

  const giveConsent = useCallback(async () => {
    setConsentBusy(true);
    setConsentError("");
    try {
      const next = await proctoringRequest<ProctoringStatus>("/consent", "POST", { stage, noticeVersion: proctoringNoticeVersion, consent: true });
      setStatus(next);
      return await enableCamera();
    } catch (error) {
      setConsentError(error instanceof Error ? error.message : "Could not record your agreement.");
      return false;
    } finally {
      setConsentBusy(false);
    }
  }, [enableCamera, stage]);

  // Switch the camera off when the stage is submitted or its timer ends.
  useEffect(() => {
    if (!active) {
      if (attemptId) stopCamera();
      return;
    }
    if (deadline === undefined) return;
    const timeout = window.setTimeout(stopCamera, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [active, attemptId, deadline, stopCamera]);

  // Resume after a refresh: the notice was already accepted, so reconnect the camera automatically.
  useEffect(() => {
    if (enabled && status?.consent && active && attemptId && camera === "off" && !requestingCamera.current) void enableCamera();
  }, [enabled, status?.consent, active, attemptId]);

  // A camera interruption still open when the stage ends is closed then.
  useEffect(() => {
    const key = cameraKey(attemptId);
    if (active || !key) return;
    const open = store.get<ProctoringEventInput>(key);
    if (open) logEvent({ ...open, endedAt: Date.now() });
    store.del(key);
  }, [active, attemptId]);

  /* ---------- Leaving the assessment window ---------- */

  useEffect(() => {
    if (!enabled || !active || !attemptId || !scope) return;
    const awayKey = `bfsi-proctoring-away:${scope}`, seenKey = `bfsi-proctoring-seen:${scope}`;
    let unloading = false;
    const now = Date.now();
    // An absence still open from before a refresh or closed tab ends now.
    const open = store.get<OpenEvent>(awayKey);
    if (open) {
      logEvent({ id: open.id, stage, attemptId, kind: "away", cause: open.cause, startedAt: open.startedAt, endedAt: now });
      store.del(awayKey);
    }
    // The marker survives only when the page unloaded mid-stage, so any marker means a reload or reconnection.
    const lastSeen = store.get<number>(seenKey);
    if (lastSeen)
      logEvent({ id: crypto.randomUUID(), stage, attemptId, kind: "reload", cause: "page_reloaded", startedAt: lastSeen, endedAt: now });
    store.set(seenKey, now);
    const heartbeat = window.setInterval(() => store.set(seenKey, Date.now()), 2000);

    const leave = (cause: "tab_hidden" | "window_blur") => {
      if (unloading || requestingCamera.current) return;
      const existing = store.get<OpenEvent>(awayKey);
      if (existing) {
        // Same absence, now known to be a tab switch or minimise: refine its cause, never count it twice.
        if (cause === "tab_hidden" && existing.cause !== cause) store.set(awayKey, { ...existing, cause });
        return;
      }
      const event = { id: crypto.randomUUID(), stage, attemptId, kind: "away" as const, cause, startedAt: Date.now() };
      store.set(awayKey, event);
      logEvent(event);
      setCounts(c => ({ ...c, tabSwitches: c.tabSwitches + 1 }));
    };
    const back = () => {
      const event = store.get<OpenEvent>(awayKey);
      if (!event || document.hidden || (event.cause === "window_blur" && !document.hasFocus())) return;
      const endedAt = Date.now();
      store.del(awayKey);
      logEvent({ id: event.id, stage, attemptId, kind: "away", cause: event.cause, startedAt: event.startedAt, endedAt });
      setWarning({ durationMs: endedAt - event.startedAt, count: countsRef.current.tabSwitches });
      setCounts(c => ({ ...c, awayMs: c.awayMs + endedAt - event.startedAt }));
    };
    const visibility = () => (document.hidden ? leave("tab_hidden") : back());
    const blur = () => leave("window_blur");
    const unload = () => {
      unloading = true;
      store.set(seenKey, Date.now());
      flushEvents();
    };
    // One absence is one event: a tab switch fires both blur and visibilitychange, but only the first opens it.
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", back);
    window.addEventListener("beforeunload", unload);
    window.addEventListener("pagehide", unload);
    if (document.hidden) leave("tab_hidden");
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", back);
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("pagehide", unload);
      if (!unloading) {
        // The stage ended (submitted or timed out): close any open absence and clear the reload marker.
        const event = store.get<OpenEvent>(awayKey);
        if (event) logEvent({ id: event.id, stage, attemptId, kind: "away", cause: event.cause, startedAt: event.startedAt, endedAt: Date.now() });
        store.del(awayKey);
        store.del(seenKey);
      }
    };
  }, [enabled, active, attemptId, scope, stage]);

  return {
    stage,
    enabled,
    loading: !status && !unavailable,
    statusError,
    /** Students may start the stage once they have accepted the notice and the camera works (or monitoring is off). */
    ready: !enabled ? !!status || unavailable : status!.consent && camera === "live",
    consent: !!status?.consent,
    policy: status?.policy,
    camera,
    cameraMessage,
    stream,
    counts,
    warning,
    consentBusy,
    consentError,
    giveConsent,
    enableCamera,
    dismissWarning: () => setWarning(null),
  };
}
export type Proctor = ReturnType<typeof useProctoring>;
