import { useEffect, useRef, useState } from "react";
import {
  countWords,
  type SetId,
  type WrittenView,
  type WrittenResponse,
} from "@bfsi/validation";
import { apiUrl, assessmentKey, studentHeaders } from "../api";

type Draft = {
  id: string;
  revision: number;
  response: WrittenResponse;
  predecessor?: string;
};
export function useWritten() {
  const [view, setView] = useState<WrittenView>(),
    live = useRef<WrittenView | undefined>(undefined);
  const [error, setError] = useState(""),
    [denied, setDenied] = useState(false),
    [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0),
    clock = useRef({ at: 0, server: 0 });
  const [draft, setDraft] = useState<Draft | null>(null),
    pending = useRef<Draft | null>(null);
  const inFlight = useRef<string | undefined>(undefined);
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  function queue<T>(fn: () => Promise<T>) {
    const p = chain.current.then(fn, fn);
    chain.current = p.catch(() => {});
    return p;
  }
  function key() {
    if (
      import.meta.env.DEV &&
      new URLSearchParams(window.location.search).get("demo") === "1"
    )
      return import.meta.env.VITE_STAGE3_DEMO_TOKEN as string | undefined;
    return assessmentKey();
  }
  async function request(path: string, method = "GET", body?: object) {
    const token = await key();
    if (!token) {
      setDenied(true);
      throw Error("Complete Stage 2 before opening Stage 3.");
    }
    const r = await fetch(apiUrl("/stage3" + path), {
      method,
      headers: studentHeaders(token, !!body),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 403) setDenied(true);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data)
      throw Error(data?.message || "The assessment service is unavailable.");
    return data as WrittenView;
  }
  function accept(v: WrittenView) {
    live.current = v;
    clock.current = { at: performance.now(), server: v.serverNow };
    setView(v);
    setRemaining(
      Math.max(
        0,
        Math.ceil(((v.attempt?.expiresAt ?? 0) - v.serverNow) / 1000),
      ),
    );
  }
  function cache(d: Draft | null) {
    pending.current = d;
    setDraft(d);
    const id = live.current?.attempt?.id;
    if (!id) return;
    if (d) sessionStorage.setItem("written-" + id, JSON.stringify(d));
    else sessionStorage.removeItem("written-" + id);
  }
  function fail(e: unknown) {
    setError(
      e instanceof Error && e.name === "Error"
        ? e.message
        : "Connection interrupted — changes may still be unsaved.",
    );
  }
  async function refresh() {
    try {
      const v = await request("/session");
      accept(v);
      const a = v.attempt;
      if (!a) return;
      const saved = sessionStorage.getItem("written-" + a.id);
      if (a.submittedAt) {
        if (saved || pending.current)
          setError(
            "Time expired. Only responses accepted before the deadline were submitted.",
          );
        cache(null);
      } else if (saved && !pending.current) {
        const d = JSON.parse(saved) as Draft;
        const receipt = a.responses[d.id]?.saveId;
        if (receipt && receipt === d.response.saveId) {
          cache(null);
        } else if (
          d.id === a.questions[a.index].id &&
          (d.revision === a.revision ||
            (receipt &&
              receipt === d.predecessor &&
              a.revision === d.revision + 1))
        ) {
          cache({ ...d, revision: a.revision });
          await save();
        } else {
          cache(null);
          setError(
            "Could not restore a draft after the attempt changed. The latest server-saved response is displayed.",
          );
        }
      }
    } catch (e) {
      fail(e);
    }
  }
  async function save() {
    clearTimeout(delay.current);
    const d = pending.current,
      a = live.current?.attempt;
    if (!d || !a || a.submittedAt) return true;
    if (a.revision !== d.revision) {
      setError("The attempt changed in another window. Reload to continue.");
      return false;
    }
    inFlight.current = d.response.saveId;
    try {
      const v = await request("/" + a.id, "PATCH", {
        action: "save",
        saveId: d.response.saveId,
        id: d.id,
        revision: d.revision,
        text: d.response.text,
        ...(d.response.html !== undefined ? { html: d.response.html } : {}),
        marked: d.response.marked,
      });
      accept(v);
      const expired = !!v.attempt?.submittedAt;
      if (expired || pending.current === d) cache(null);
      else if (pending.current)
        cache({ ...pending.current, revision: v.attempt!.revision });
      setError(
        expired ? "Time expired. Unsaved changes were not included." : "",
      );
      return !expired;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      inFlight.current = undefined;
    }
  }
  function edit(text: string, marked: boolean, immediate = false, html?: string) {
    const a = live.current?.attempt;
    if (!a || a.submittedAt) return;
    cache({
      id: a.questions[a.index].id,
      revision: a.revision,
      predecessor: inFlight.current,
      response: {
        text,
        ...(html !== undefined ? { html } : {}),
        marked,
        words: countWords(text),
        saveId: crypto.randomUUID(),
      },
    });
    clearTimeout(delay.current);
    if (immediate) void queue(save);
    else delay.current = setTimeout(() => void queue(save), 650);
  }
  async function go(index: number) {
    setBusy(true);
    try {
      await queue(async () => {
        if (!(await save())) return;
        const a = live.current?.attempt;
        if (!a || a.submittedAt) return;
        accept(
          await request("/" + a.id, "PATCH", {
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
  async function start(choice: { code?: string; setId?: SetId }) {
    setBusy(true);
    try {
      accept(await request("/start", "POST", choice));
      setError("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void queue(refresh);
    return () => clearTimeout(delay.current);
  }, []);
  const active = !!view?.attempt && !view.attempt.submittedAt;
  useEffect(() => {
    if (!active) return;
    let last = performance.now(),
      syncing = false;
    const timer = setInterval(() => {
      const a = live.current?.attempt;
      if (!a || a.submittedAt) return;
      const now = performance.now();
      const s = Math.max(
        0,
        Math.ceil(
          (a.expiresAt - clock.current.server - now + clock.current.at) / 1000,
        ),
      );
      setRemaining(s);
      if (!syncing && now - last > (s === 0 ? 1100 : 20000)) {
        syncing = true;
        last = now;
        void queue(refresh).finally(() => {
          syncing = false;
        });
      }
    }, 150);
    return () => clearInterval(timer);
  }, [active]);
  async function autofill(mode = "sample") {
    setBusy(true);
    try {
      return await queue(async () => {
        if (!(await save())) return false;
        const a = live.current?.attempt;
        if (!a || a.submittedAt) return false;
        const next = await request("/" + a.id, "PATCH", { action: "autofill", revision: a.revision, mode });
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
    setError("");
    try {
      return await queue(async () => {
        if (!(await save())) return false;
        const attempt = live.current?.attempt;
        if (!attempt) return false;
        if (!attempt.submittedAt)
          accept(await request("/" + attempt.id + "/submit", "POST"));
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
    draft,
    busy,
    error,
    denied,
    remaining,
    edit,
    go,
    start,
    flush: () => queue(save),
    autofill,
    submitTest,
    retry: () =>
      queue(async () => {
        setError("");
        if (pending.current) await save();
        else await refresh();
      }),
  };
}
