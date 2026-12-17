import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Calculator as CalcIcon, Eraser, PenLine, Redo2, Undo2, X } from "lucide-react";

/* ------------------------------------------------------------------ calculator arithmetic
 * A small recursive-descent evaluator. It never executes text as code. Order follows BODMAS:
 * brackets first, then × and ÷ (left to right), then + and − (left to right). A number written
 * straight before a bracket multiplies it: 2(3 + 4) = 14. Percent follows the usual
 * business-calculator rule: after + or −, "b%" means b% of the value before it
 * (200 + 10% = 220); anywhere else it means b ÷ 100 (450 × 12% = 54).
 */
type Op = "+" | "−" | "×" | "÷";
type Token = { t: "num"; v: number } | { t: "op"; v: Op } | { t: "pct" } | { t: "(" } | { t: ")" };

export function tokenize(expr: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (c === " ") { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      const text = expr.slice(i, j);
      if ((text.match(/\./g) ?? []).length > 1 || text === ".") return null;
      out.push({ t: "num", v: Number(text) });
      i = j;
    } else if (c === "%") { out.push({ t: "pct" }); i++; }
    else if (c === "(" || c === ")") { out.push({ t: c }); i++; }
    else if ("+−×÷".includes(c)) { out.push({ t: "op", v: c as Op }); i++; }
    else return null;
  }
  return out;
}

class CalcError extends Error {}

/** Opens brackets left unclosed are closed at the end, as most calculators do. */
export function closeBrackets(expr: string) {
  let depth = 0;
  for (const c of expr) depth += c === "(" ? 1 : c === ")" ? -1 : 0;
  return depth > 0 ? expr + ")".repeat(depth) : expr;
}

export function evaluate(input: string): number {
  const tokens = tokenize(closeBrackets(input));
  if (!tokens || tokens.length === 0) throw new CalcError("Invalid expression");
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v: string) => { const t = peek(); return t?.t === "op" && v.includes(t.v); };
  type Value = { v: number; pct: boolean };
  // expr := term (("+" | "−") term)*
  const expr = (): number => {
    const first = term();
    let total = first.pct ? first.v / 100 : first.v;
    while (isOp("+−")) {
      const op = (tokens[p++] as { v: Op }).v;
      const rhs = term();
      const r = rhs.pct ? (total * rhs.v) / 100 : rhs.v;
      total = op === "+" ? total + r : total - r;
    }
    return total;
  };
  // term := factor (("×" | "÷" | implied ×) factor)*
  const term = (): Value => {
    const first = factor();
    let v = first.v, pct = first.pct, single = true;
    for (;;) {
      let op: "×" | "÷";
      if (isOp("×÷")) op = (tokens[p++] as { v: "×" | "÷" }).v;
      else if (peek()?.t === "(" || peek()?.t === "num") op = "×"; // 2(3+4), (2)(3)
      else break;
      const rhs = factor();
      if (pct) { v /= 100; pct = false; }
      const r = rhs.pct ? rhs.v / 100 : rhs.v;
      if (op === "÷" && r === 0) throw new CalcError("Cannot divide by zero");
      v = op === "×" ? v * r : v / r;
      single = false;
    }
    return { v, pct: single && pct };
  };
  // factor := "−"* (number | "(" expr ")") "%"?
  const factor = (): Value => {
    let sign = 1;
    while (isOp("−")) { sign = -sign; p++; }
    const tok = tokens[p++];
    let v: number;
    if (tok?.t === "num") v = tok.v;
    else if (tok?.t === "(") {
      v = expr();
      if (tokens[p++]?.t !== ")") throw new CalcError("Invalid expression");
    } else throw new CalcError("Invalid expression");
    let pct = false;
    if (peek()?.t === "pct") { pct = true; p++; }
    return { v: sign * v, pct };
  };
  const total = expr();
  if (p !== tokens.length) throw new CalcError("Invalid expression");
  if (!Number.isFinite(total)) throw new CalcError("Result too large");
  return total;
}

export function formatResult(v: number) {
  const clean = Number(v.toPrecision(12));
  if (Math.abs(clean) >= 1e15) return clean.toExponential(6);
  return String(clean);
}

/* ------------------------------------------------------------------ floating, movable panel */
function usePanelPosition(initial: () => { x: number; y: number }, width: number) {
  const [pos, setPos] = useState(() => {
    const p = initial();
    return { x: Math.min(p.x, Math.max(0, window.innerWidth - Math.min(width, window.innerWidth - 16) - 8)), y: p.y };
  });
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  // Keep the panel on screen when the window is resized or a phone rotates.
  useEffect(() => {
    const fit = () => setPos((p) => ({
      x: Math.max(0, Math.min(p.x, window.innerWidth - Math.min(width, window.innerWidth - 16) - 8)),
      y: Math.max(0, Math.min(p.y, window.innerHeight - 48)),
    }));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [width]);
  const start = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLElement>, width: number) => {
    if (!drag.current) return;
    const x = Math.min(Math.max(0, e.clientX - drag.current.dx), Math.max(0, window.innerWidth - width));
    const y = Math.min(Math.max(0, e.clientY - drag.current.dy), Math.max(0, window.innerHeight - 48));
    setPos({ x, y });
  };
  const end = () => { drag.current = null; };
  return { pos, start, move, end };
}

function Panel({ title, label, width, initial, onClose, children, onKeyDown, className }: {
  title: ReactNode; label: string; width: number; initial: () => { x: number; y: number };
  onClose: () => void; children: ReactNode; onKeyDown?: (e: React.KeyboardEvent) => void; className?: string;
}) {
  const { pos, start, move, end } = usePanelPosition(initial, width);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div ref={ref} className={"tool-panel " + (className ?? "")} role="dialog" aria-label={label} tabIndex={-1}
      style={{ left: pos.x, top: pos.y, width: `min(${width}px, calc(100vw - 16px))` }} onKeyDown={onKeyDown}>
      <div className="tool-panel-head" onPointerDown={start} onPointerMove={(e) => move(e, Math.min(width, window.innerWidth - 16))}
        onPointerUp={end} onPointerCancel={end} title="Drag to move">
        <strong>{title}</strong>
        <button type="button" className="tool-close" aria-label={"Close " + label.toLowerCase()} onClick={onClose}><X size={16} /></button>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ calculator */
const KEYS = ["C", "⌫", "(", ")", "7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", "0", ".", "%", "+", "00", "="];

export function Calculator({ onClose }: { onClose: () => void }) {
  const [expr, setExpr] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState("");
  const press = (k: string) => {
    setError(null);
    if (k !== "=") setLast("");
    if (k === "C") { setExpr(""); setResult(null); return; }
    if (k === "⌫") { setExpr((s) => s.slice(0, -1)); setResult(null); return; }
    if (k === "=") {
      if (!expr) return;
      try {
        const v = formatResult(evaluate(expr));
        setLast(closeBrackets(expr));
        setResult(v);
        setExpr(v.includes("e") ? "" : v.startsWith("-") ? "−" + v.slice(1) : v);
      } catch (e) {
        setError(e instanceof CalcError ? e.message : "Invalid expression");
      }
      return;
    }
    setResult(null);
    setExpr((s) => {
      const last = s.slice(-1);
      const open = [...s].filter((c) => c === "(").length - [...s].filter((c) => c === ")").length;
      if (s.length >= 60) return s;
      if ("+×÷".includes(k)) {
        if (s === "" || last === "(") return s;
        return "+−×÷".includes(last) ? s.slice(0, -1) + k : s + k;
      }
      if (k === "−") return last === "−" ? s : s + k;
      if (k === "%") return s === "" || "+−×÷%(".includes(last) ? s : s + k;
      if (k === "(") return s + k;
      if (k === ")") return open > 0 && !"+−×÷(".includes(last) ? s + k : s;
      if (last === ")" || last === "%") return s + "×" + k; // a number after a bracket or percent multiplies
      return s + k;
    });
  };
  const keyMap: Record<string, string> = { "*": "×", x: "×", X: "×", "/": "÷", "-": "−", Enter: "=", "=": "=", Backspace: "⌫", Escape: "C", Delete: "C" };
  return (
    <Panel title={<><CalcIcon size={15} /> Calculator</>} label="Calculator" width={260} className="calculator"
      initial={() => ({ x: Math.max(8, window.innerWidth - 284), y: Math.max(8, window.innerHeight - 470) })}
      onClose={onClose}
      onKeyDown={(e) => {
        const k = keyMap[e.key] ?? (/^[0-9.+%()]$/.test(e.key) ? e.key : null);
        if (!k) return;
        e.preventDefault();
        e.stopPropagation();
        press(k);
      }}>
      <output className="calc-display" aria-live="polite">
        <small>{result !== null && last ? last + " =" : " "}</small>
        <span className={error ? "calc-error" : ""}>{error ?? (expr || "0")}</span>
      </output>
      <div className="calc-keys">
        {KEYS.map((k) => (
          <button type="button" key={k} className={k === "=" ? "calc-eq calc-wide" : "+−×÷%()".includes(k) ? "calc-op" : k === "C" || k === "⌫" ? "calc-fn" : ""}
            aria-label={{ "⌫": "Backspace", C: "Clear", "(": "Open bracket", ")": "Close bracket", "÷": "Divide", "×": "Multiply", "−": "Subtract", "+": "Add", "%": "Percent", "=": "Equals" }[k] ?? k}
            onClick={() => press(k)}>{k}</button>
        ))}
      </div>
      <p className="tool-note">Rough work only. Your answer is not filled in automatically.</p>
    </Panel>
  );
}

/* ------------------------------------------------------------------ scribble board */
type Stroke = { erase: boolean; points: number[] };
const BOARD_W = 640, BOARD_H = 400;
const storageKey = (attemptId: string, questionId: string) => `bs-scribble:${attemptId}:${questionId}`;

function loadStrokes(key: string): Stroke[] {
  try {
    const raw = sessionStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s) => s && Array.isArray(s.points)) : [];
  } catch {
    return [];
  }
}

export function ScribbleBoard({ attemptId, questionId, onClose }: { attemptId: string; questionId: string; onClose: () => void }) {
  const key = storageKey(attemptId, questionId);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>(() => loadStrokes(key));
  const [undone, setUndone] = useState<Stroke[]>([]);
  const [tool, setTool] = useState<"pen" | "eraser">("pen");
  const [confirmClear, setConfirmClear] = useState(false);
  const current = useRef<Stroke | null>(null);

  // A different question has its own notes.
  useEffect(() => { setStrokes(loadStrokes(key)); setUndone([]); setConfirmClear(false); }, [key]);
  useEffect(() => {
    try { strokes.length ? sessionStorage.setItem(key, JSON.stringify(strokes)) : sessionStorage.removeItem(key); }
    catch { /* storage full or unavailable: notes stay for this view only */ }
  }, [key, strokes]);

  const draw = (list: Stroke[]) => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, BOARD_W, BOARD_H);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of list) {
      ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
      ctx.lineWidth = s.erase ? 22 : 2.5;
      ctx.strokeStyle = "#111";
      ctx.beginPath();
      const pts = s.points;
      ctx.moveTo(pts[0], pts[1]);
      if (pts.length === 2) ctx.lineTo(pts[0] + 0.1, pts[1] + 0.1);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  };
  useEffect(() => draw(strokes), [strokes]);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * BOARD_W), Math.round(((e.clientY - r.top) / r.height) * BOARD_H)];
  };
  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    current.current = { erase: tool === "eraser", points: point(e) };
    draw([...strokes, current.current]);
  };
  const moveTo = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!current.current) return;
    const s = current.current;
    if (s.points.length > 4000) return;
    s.points.push(...point(e));
    draw([...strokes, s]);
  };
  const up = () => {
    if (!current.current) return;
    const s = current.current;
    current.current = null;
    setStrokes((list) => [...list, s]);
    setUndone([]);
  };
  const undo = () => {
    if (!strokes.length) return;
    setUndone((u) => [...u, strokes[strokes.length - 1]]);
    setStrokes((list) => list.slice(0, -1));
  };
  const redo = () => {
    if (!undone.length) return;
    setStrokes((list) => [...list, undone[undone.length - 1]]);
    setUndone((u) => u.slice(0, -1));
  };

  return (
    <Panel title={<><PenLine size={15} /> Scribble Board</>} label="Scribble board" width={560} className="scribble"
      initial={() => ({ x: Math.max(8, window.innerWidth - 584), y: Math.max(8, Math.min(140, window.innerHeight - 480)) })}
      onClose={onClose}
      onKeyDown={(e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
        else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
      }}>
      <div className="scribble-tools" role="toolbar" aria-label="Scribble board tools">
        <button type="button" aria-pressed={tool === "pen"} onClick={() => setTool("pen")}><PenLine size={15} /> Pencil</button>
        <button type="button" aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")}><Eraser size={15} /> Eraser</button>
        <button type="button" onClick={undo} disabled={!strokes.length} aria-label="Undo"><Undo2 size={15} /> Undo</button>
        <button type="button" onClick={redo} disabled={!undone.length} aria-label="Redo"><Redo2 size={15} /> Redo</button>
        {confirmClear ? (
          <span className="scribble-confirm">Clear all notes?
            <button type="button" className="danger" onClick={() => { setStrokes([]); setUndone([]); setConfirmClear(false); }}>Clear</button>
            <button type="button" onClick={() => setConfirmClear(false)}>Keep</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} disabled={!strokes.length}>Clear board</button>
        )}
      </div>
      <canvas ref={canvas} width={BOARD_W} height={BOARD_H} className={"scribble-canvas " + tool}
        aria-label="Drawing area for rough work" onPointerDown={down} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up}
        onContextMenu={(e) => e.preventDefault()} />
      <p className="tool-note">Rough work only. Notes are kept for this question on this device and are never submitted or scored.</p>
    </Panel>
  );
}

/** Buttons for the response panel header, plus the open tool. */
export function QuestionTools({ calculator, attemptId, questionId, disabled }: {
  calculator: boolean; attemptId: string; questionId: string; disabled: boolean;
}) {
  const [open, setOpen] = useState<"calc" | "board" | null>(null);
  // The calculator is only for calculation questions: moving to another question closes it.
  useEffect(() => { if (!calculator) setOpen((o) => (o === "calc" ? null : o)); }, [calculator, questionId]);
  useEffect(() => { if (disabled) setOpen(null); }, [disabled]);
  return (
    <>
      {calculator && (
        <button type="button" className="tool-button" aria-pressed={open === "calc"} disabled={disabled}
          onClick={() => setOpen(open === "calc" ? null : "calc")}><CalcIcon size={15} /> Calculator</button>
      )}
      <button type="button" className="tool-button" aria-pressed={open === "board"} disabled={disabled}
        onClick={() => setOpen(open === "board" ? null : "board")}><PenLine size={15} /> Scribble Board</button>
      {open === "calc" && calculator && createPortal(<Calculator onClose={() => setOpen(null)} />, document.body)}
      {open === "board" && createPortal(<ScribbleBoard attemptId={attemptId} questionId={questionId} onClose={() => setOpen(null)} />, document.body)}
    </>
  );
}
