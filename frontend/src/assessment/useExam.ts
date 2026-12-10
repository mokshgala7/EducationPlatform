import { useCallback, useEffect, useRef, useState } from "react";
import type { ExamView, ResponseState, SetId } from "@bfsi/validation";
import { apiUrl, assessmentKey } from "../api";
const base = () => apiUrl("/stage2/exam");
class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
async function call(
  path: string,
  method = "GET",
  body?: object,
): Promise<ExamView> {
  const token = await assessmentKey();
  if (!token) throw new RequestError(403, "Complete Stage 1 first.");
  const r = await fetch(base() + path, {
    method,
    headers: {
      "Idempotency-Key": token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new RequestError(
      r.status,
      data.message || "The assessment service is unavailable.",
    );
  }
  const view: ExamView = await r.json();
  const a = view.attempt;
  if (a?.exposure) {
    const exposure = await fetch(base() + "/" + a.id + "/exposure", {
      headers: { "Idempotency-Key": token },
      signal: AbortSignal.timeout(8000),
    });
    if (exposure.status === 410) {
      delete a.exposure;
      view.serverNow = (await exposure.json()).serverNow;
    } else if (exposure.ok) {
      const event = await exposure.json();
      view.serverNow = event.serverNow;
      a.exposure = event;
    } else
      throw new RequestError(
        exposure.status,
        "Could not load the memory display.",
      );
  }
  return view;
}
type Draft = { id: string; revision: number; value: ResponseState };
export function useExam() {
  const [view, setView] = useState<ExamView>(),
    latest = useRef<ExamView | undefined>(undefined);
  const [error, setError] = useState(""),
    [denied, setDenied] = useState(false),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null),
    pending = useRef<Draft | null>(null);
  const [remaining, setRemaining] = useState(0),
    [exposureLeft, setExposureLeft] = useState(0);
  const clock = useRef({ at: 0, server: 0 });
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const queue = useCallback(<T>(work: () => Promise<T>) => {
    const p = chain.current.then(work, work);
    chain.current = p.catch(() => {});
    return p;
  }, []);
  const accept = useCallback((v: ExamView) => {
    latest.current = v;
    clock.current = { at: performance.now(), server: v.serverNow };
    setRemaining(
      Math.max(
        0,
        Math.ceil(((v.attempt?.expiresAt || 0) - v.serverNow) / 1000),
      ),
    );
    setExposureLeft(
      Math.max(0, (v.attempt?.exposure?.until || 0) - v.serverNow),
    );
    setView(v);
  }, []);
  function fail(e: unknown) {
    if (e instanceof RequestError && e.status === 403) setDenied(true);
    setError(
      e instanceof RequestError
        ? e.message
        : "Connection interrupted. Retry to sync with the server.",
    );
  }
  function store(d: Draft | null) {
    pending.current = d;
    setDraft(d);
    const a = latest.current?.attempt;
    if (!a) return;
    const key = "exam-draft-" + a.id;
    if (d) sessionStorage.setItem(key, JSON.stringify(d));
    else sessionStorage.removeItem(key);
  }
  async function refresh() {
    try {
      const v = await call("/session");
      accept(v);
      if (v.stage === "result") {
        if (pending.current)
          setError(
            "Time expired. Only answers saved before the deadline were scored.",
          );
        store(null);
      }
      if (v.stage === "exam" && v.attempt && !pending.current) {
        const saved = sessionStorage.getItem("exam-draft-" + v.attempt.id);
        if (saved) {
          const d: Draft = JSON.parse(saved);
          if (
            d.revision === v.attempt.revision &&
            d.id === v.attempt.questions[v.attempt.index].id
          ) {
            store(d);
            clearTimeout(debounce.current);
            debounce.current = setTimeout(() => void queue(save), 0);
          } else sessionStorage.removeItem("exam-draft-" + v.attempt.id);
        }
      }
    } catch (e) {
      fail(e);
    }
  }
  useEffect(() => {
    void queue(refresh);
    return () => clearTimeout(debounce.current);
  }, []);
  useEffect(() => {
    if (view?.stage !== "exam") return;
    let lastCheck = performance.now(),
      checking = false;
    const timer = setInterval(() => {
      const a = latest.current?.attempt;
      if (!a) return;
      const now = clock.current.server + performance.now() - clock.current.at;
      const s = Math.max(0, Math.ceil((a.expiresAt - now) / 1000));
      setRemaining(s);
      setExposureLeft(Math.max(0, (a.exposure?.until || 0) - now));
      const needsUpdate =
        s === 0 ||
        (a.exposure && now >= a.exposure.until) ||
        performance.now() - lastCheck > 20000;
      if (
        needsUpdate &&
        !checking &&
        performance.now() - lastCheck > (s === 0 ? 1000 : 150)
      ) {
        checking = true;
        lastCheck = performance.now();
        void queue(refresh).finally(() => {
          checking = false;
        });
      }
    }, 150);
    return () => clearInterval(timer);
  }, [view?.stage, queue]);
  async function save() {
    clearTimeout(debounce.current);
    const d = pending.current,
      a = latest.current?.attempt;
    if (!d || !a) return true;
    if (a.revision !== d.revision) {
      setError(
        "Another window changed this attempt. Reload to use its latest saved answers.",
      );
      return false;
    }
    try {
      const v = await call("/" + a.id, "PATCH", {
        action: "save",
        id: d.id,
        revision: d.revision,
        response: d.value,
      });
      accept(v);
      if (v.stage === "result" || pending.current === d) store(null);
      else if (pending.current)
        store({ ...pending.current, revision: v.attempt!.revision });
      setError(
        v.stage === "result"
          ? "Time expired. Only previously saved answers were scored."
          : "",
      );
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }
  function edit(value: ResponseState, typed = false) {
    const a = latest.current?.attempt;
    if (!a) return;
    store({ id: a.questions[a.index].id, revision: a.revision, value });
    clearTimeout(debounce.current);
    if (typed) debounce.current = setTimeout(() => void queue(save), 300);
    else void queue(save);
  }
  async function go(index: number) {
    setBusy(true);
    try {
      await queue(async () => {
        if (!(await save())) return;
        const a = latest.current!.attempt!;
        accept(
          await call("/" + a.id, "PATCH", {
            action: "visit",
            index,
            revision: a.revision,
          }),
        );
        setError("");
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function start(setId: SetId) {
    setBusy(true);
    try {
      accept(await call("/start", "POST", { setId }));
      setError("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function autofill() {
    setBusy(true);
    try {
      return await queue(async () => {
        if (!(await save())) return false;
        const a = latest.current?.attempt;
        if (!a || a.submittedAt) return false;
        const next = await call("/" + a.id, "PATCH", { action: "autofill", revision: a.revision });
        accept(next);
        setError("");
        return !next.attempt?.submittedAt;
      });
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function submitTest() {
    setBusy(true);
    try {
      return await queue(async () => {
        if (!(await save())) return false;
        const view = latest.current;
        if (view?.stage === "result") return true;
        if (!view?.attempt) return false;
        accept(await call("/" + view.attempt.id + "/submit", "POST"));
        setError("");
        return true;
      });
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    view,
    error,
    denied,
    busy,
    draft,
    remaining,
    exposureLeft,
    edit,
    go,
    start,
    retry: () =>
      queue(async () => {
        if (pending.current) await save();
        else {
          setError("");
          await refresh();
        }
      }),
    flush: () => queue(save),
    autofill,
    submitTest,
  };
}
