import { AssessmentQuestionsPage } from "./QuestionEditor";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  adminRoleLabels, adminRoles, statusLabels,
  type AdminRole, type AdminSessionView, type AdminUserRow, type AuditEntry, type CandidateDetail, type CandidatePage,
  bestClasses, type CandidateRow, type CandidateStatus, type DashboardStatus, type FinalReport, type PortalDashboard, type Quadrant,
  type RetryRequestView, type StageState, type ResultEmailStatus, type CourseStatus, type CourseStudent,
} from "@bfsi/validation";
import { apiUrl } from "../api";
import { Radar } from "../assessment/Results";
import { BeyondSureLogo } from "../site/Site";
import { adminRequest, Evaluate, FullReport, Loading, Queue, useAdminData } from "./Admin";
import { AccessCodes, PilotExport, TesterTools } from "./AdminExtras";
import { ProctoringDetails } from "./ProctoringDetails";
import "../assessment/exam.css";
import "../assessment/results.css";
import "./admin.css";
import "./portal.css";

const BASE = "/beyond-sure-admin-portal";
const tokenKey = "bs-admin-session";
const when = (ms: number | null | undefined) => ms ? new Date(ms).toLocaleString() : "—";

async function authRequest<T>(path: string, body: object, token?: string): Promise<T> {
  const response = await fetch(apiUrl("/admin/auth" + path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "The administrator service is unavailable.");
  return data;
}

// ------------------------------------------------------------------ Session
export default function Portal() {
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey) ?? "");
  const [admin, setAdmin] = useState<AdminSessionView>();
  const [checking, setChecking] = useState(!!token);
  const signOut = useCallback((callServer = true) => {
    if (callServer && token) void authRequest("/logout", {}, token).catch(() => {});
    sessionStorage.removeItem(tokenKey);
    setToken("");
    setAdmin(undefined);
  }, [token]);
  useEffect(() => {
    if (!token) return;
    authRequest<AdminSessionView>("/me", {}, token).then(setAdmin, () => signOut(false)).finally(() => setChecking(false));
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const expired = () => signOut(false);
    window.addEventListener("bfsi-admin-signed-out", expired);
    return () => window.removeEventListener("bfsi-admin-signed-out", expired);
  }, [signOut]);
  if (checking) return <div className="bs-portal bs-center"><p>Checking your session…</p></div>;
  if (!token || !admin) return <Login onSignedIn={(t, a) => { sessionStorage.setItem(tokenKey, t); setToken(t); setAdmin(a); }} />;
  if (admin.mustChangePassword) return (
    <div className="bs-portal bs-center">
      <section className="bs-login">
        <BeyondSureLogo />
        <h1>Set your password</h1>
        <p>You signed in with a one-time password. Choose your own password to continue.</p>
        <ChangePassword token={token} onChanged={setAdmin} />
        <button type="button" className="bs-link" onClick={() => signOut()}>Sign out</button>
      </section>
    </div>
  );
  return <Shell token={token} admin={admin} setAdmin={setAdmin} signOut={() => signOut()} />;
}

function Login({ onSignedIn }: { onSignedIn: (token: string, admin: AdminSessionView) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await authRequest<{ token: string; admin: AdminSessionView }>("/login", { email, password });
      onSignedIn(result.token, result.admin);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="bs-portal bs-center">
      <form className="bs-login" onSubmit={submit}>
        <BeyondSureLogo />
        <h1>Administrator sign-in</h1>
        <p>Educational Assessment — Admin Portal</p>
        <label>Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
        {error && <p role="alert" className="bs-error">{error}</p>}
        <button className="bs-btn primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}

function ChangePassword({ token, onChanged }: { token: string; onChanged: (admin: AdminSessionView) => void }) {
  const [form, setForm] = useState({ current: "", next: "", repeat: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.next !== form.repeat) { setMessage("The new passwords do not match."); return; }
    setBusy(true);
    setMessage("");
    try {
      onChanged(await authRequest<AdminSessionView>("/password", { current: form.current, next: form.next }, token));
      setForm({ current: "", next: "", repeat: "" });
      setMessage("Password changed.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not change the password.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="bs-form" onSubmit={submit}>
      <label>Current password<input type="password" autoComplete="current-password" required value={form.current} onChange={e => setForm(f => ({ ...f, current: e.target.value }))} /></label>
      <label>New password<input type="password" autoComplete="new-password" required minLength={10} value={form.next} onChange={e => setForm(f => ({ ...f, next: e.target.value }))} /></label>
      <label>Repeat new password<input type="password" autoComplete="new-password" required value={form.repeat} onChange={e => setForm(f => ({ ...f, repeat: e.target.value }))} /></label>
      <p className="bs-hint">At least 10 characters, with at least one letter and one number.</p>
      {message && <p role="status">{message}</p>}
      <button className="bs-btn primary" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
    </form>
  );
}

// ------------------------------------------------------------------ Layout
const nav = [
  ["", "Dashboard", "view"], ["candidates", "Candidates", "view"], ["codes", "Assessment Codes", "codes"], ["assessment", "Assessment", "questions"],
  ["evaluation", "Stage 3 Evaluation", "evaluate"], ["classification", "Quadrants", "view"], ["course", "Personality Course", "view"],
  ["retries", "Retry Approvals", "view"], ["proctoring", "Proctoring", "view"], ["activity", "Activity Logs", "view"],
  ["links", "Assessment Links", "view"], ["admins", "Administrator Management", "manage_admins"], ["settings", "Settings", null],
] as const;

interface Ctx { includeTests: boolean; setIncludeTests: (value: boolean) => void; token: string; admin: AdminSessionView; can: (p: string) => boolean; openCandidate: (id: string, tab?: string) => void }

function Shell({ token, admin, setAdmin, signOut }: { token: string; admin: AdminSessionView; setAdmin: (a: AdminSessionView) => void; signOut: () => void }) {
  const [params, setParams] = useSearchParams();
  const [menu, setMenu] = useState(false);
  const can = (p: string) => (admin.permissions as readonly string[]).includes(p);
  const [includeTests, setIncludeTests] = useState(true);
  const ctx: Ctx = {
    includeTests, setIncludeTests,
    token, admin, can,
    openCandidate: (id, tab) => setParams(p => { p.set("candidate", id); if (tab) p.set("tab", tab); else p.delete("tab"); return p; }),
  };
  const candidate = params.get("candidate");
  const [version, setVersion] = useState(0);
  return (
    <div className="bs-portal">
      <header className="bs-top">
        <Link to={BASE} className="bs-brand"><BeyondSureLogo /></Link>
        <span className="bs-title">Educational Assessment — Admin Portal</span>
        <div className="bs-account">
          <button type="button" aria-expanded={menu} onClick={() => setMenu(m => !m)}>
            <span className="bs-avatar" aria-hidden="true">{admin.name.slice(0, 1).toUpperCase()}</span>
            <span>{admin.name}<small>{adminRoleLabels[admin.role]}</small></span>
          </button>
          {menu && (
            <div className="bs-menu" role="menu" onClick={() => setMenu(false)}>
              <p>{admin.email}</p>
              <Link role="menuitem" to={BASE + "/settings"}>Change password</Link>
              <button role="menuitem" type="button" onClick={signOut}>Log out</button>
            </div>
          )}
        </div>
      </header>
      <div className="bs-body">
        <nav className="bs-nav" aria-label="Admin portal">
          {nav.filter(([, , p]) => !p || can(p)).map(([path, label]) => (
            <NavLink key={label} to={path ? `${BASE}/${path}` : BASE} end={!path}>{label}</NavLink>
          ))}
          <button type="button" onClick={signOut}>Logout</button>
        </nav>
        <main className="bs-main" key={version}>
          <Routes>
            <Route index element={<DashboardPage ctx={ctx} />} />
            <Route path="candidates" element={<CandidatesPage ctx={ctx} />} />
            <Route path="candidates/qa" element={<Navigate replace to={BASE + "/candidates?q=BFSI-QA-"} />} />
            <Route path="codes" element={can("codes") ? <AccessCodes adminKey={token} /> : <Denied />} />
            <Route path="assessment" element={can("questions") ? <AssessmentQuestionsPage token={token} /> : <Denied />} />
            <Route path="evaluation" element={can("evaluate") ? <EvaluationQueue ctx={ctx} /> : <Denied />} />
            <Route path="evaluation/:attemptId" element={can("evaluate") ? <EvaluationPage ctx={ctx} /> : <Denied />} />
            <Route path="classification" element={<ClassificationPage ctx={ctx} />} />
            <Route path="course" element={<CoursePage ctx={ctx} />} />
            <Route path="retries" element={<RetriesPage ctx={ctx} />} />
            <Route path="proctoring" element={<ProctoringPage ctx={ctx} />} />
            <Route path="activity" element={<ActivityPage ctx={ctx} />} />
            <Route path="links" element={<LinksPage />} />
            <Route path="admins" element={can("manage_admins") ? <AdminsPage ctx={ctx} /> : <Denied />} />
            <Route path="settings" element={<SettingsPage ctx={ctx} setAdmin={setAdmin} />} />
            <Route path="*" element={<Navigate to={BASE} replace />} />
          </Routes>
        </main>
      </div>
      {candidate && <CandidateDrawer ctx={ctx} studentId={candidate} tab={params.get("tab") ?? "overview"}
        setTab={t => setParams(p => { p.set("tab", t); return p; }, { replace: true })}
        close={(changed) => { setParams(p => { p.delete("candidate"); p.delete("tab"); return p; }); if (changed) setVersion(v => v + 1); }} />}
    </div>
  );
}
const Denied = () => <p role="alert">Your role does not include this section.</p>;
function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="bs-head"><h1>{title}</h1>{children && <div className="bs-head-actions">{children}</div>}</div>;
}

// ------------------------------------------------------------------ Shared pieces
const quadrantMeta: Record<Quadrant, { symbol: string; name: string; cls: string }> = {
  PLUS_PLUS: { symbol: "++", name: "Must Want", cls: "q-pp" },
  PLUS_MINUS: { symbol: "+−", name: "Keep", cls: "q-pm" },
  MINUS_PLUS: { symbol: "−+", name: "Conditional Keep", cls: "q-mp" },
  MINUS_MINUS: { symbol: "−−", name: "Eliminated", cls: "q-mm" },
};
const statusText: Record<CandidateStatus, string> = {
  completed: "Completed", pending_evaluation: "Pending evaluation", incomplete: "Incomplete",
  retry_requested: "Retry requested", registered: "Registered",
};
function ClassBadge({ row }: { row: Pick<CandidateRow, "reportStatus" | "boundary"> }) {
  const q = quadrantMeta[row.reportStatus as Quadrant];
  if (q) return <span className={"bs-badge " + q.cls}>{q.symbol} {q.name}{row.boundary ? " · boundary" : ""}</span>;
  const text: Partial<Record<DashboardStatus, string>> = {
    NOT_CLASSIFIED_INSUFFICIENT: "Not classified",
    AWAITING_STAGE3_EVALUATION: "Awaiting Stage 3", IN_PROGRESS: "—",
  };
  return <span className={row.reportStatus === "IN_PROGRESS" ? "" : "bs-badge neutral"}>{text[row.reportStatus] ?? statusLabels[row.reportStatus]}</span>;
}
const stageMark: Record<StageState, [string, string]> = {
  not_started: ["", "Not started"], in_progress: ["part", "In progress"], submitted: ["done", "Submitted"],
  evaluated: ["done", "Evaluated"], retry_approved: ["retry", "Retry approved"],
};
function StageDots({ stages }: { stages: CandidateRow["stages"] }) {
  const list: [string, StageState][] = [["1", stages.stage1 ? "submitted" : "not_started"], ["2", stages.stage2], ["3", stages.stage3], ["4", stages.stage4]];
  const done = list.filter(([, s]) => s === "submitted" || s === "evaluated").length;
  return (
    <span className="bs-dots" aria-label={`${done} of 4 stages complete`}>
      {list.map(([n, s]) => <span key={n} className={"bs-dot " + stageMark[s][0]} title={`Stage ${n}: ${stageMark[s][1]}`}>{n}</span>)}
    </span>
  );
}
function TestBadge() {
  return <span className="bs-badge bs-test">TEST STUDENT</span>;
}

function TestFilter({ ctx }: { ctx: Ctx }) {
  return <label className="bs-test-filter">
    <input type="checkbox" checked={ctx.includeTests} onChange={e => ctx.setIncludeTests(e.target.checked)} />
    Include test students
  </label>;
}

type ScoreSort = "" | "score_asc" | "score_desc";
const nextScoreSort = (sort: ScoreSort): ScoreSort => sort === "" ? "score_asc" : sort === "score_asc" ? "score_desc" : "";
function CandidateTable({ rows: given, ctx, tab, empty = "No candidates match.", sort: serverSort, onSort }: {
  rows: CandidateRow[]; ctx: Ctx; tab?: string; empty?: string; sort?: ScoreSort; onSort?: (sort: ScoreSort) => void;
}) {
  // The Candidates page sorts on the server (it has pages); the shorter lists sort here.
  const [localSort, setLocalSort] = useState<ScoreSort>("");
  const sort = onSort ? serverSort ?? "" : localSort;
  if (!given.length) return <p className="bs-empty">{empty}</p>;
  const rows = onSort || !sort ? given : [...given].sort((a, b) => {
    const x = a.combined === null ? null : Number(a.combined), y = b.combined === null ? null : Number(b.combined);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sort === "score_asc" ? x - y : y - x;
  });
  const sortLabel = sort === "score_asc" ? "lowest first" : sort === "score_desc" ? "highest first" : "not sorted";
  return (
    <div className="bs-table-wrap">
      <table className="bs-table bs-candidates">
        <thead><tr>
          <th>Student ID</th><th>Candidate Name</th><th>Stage Progress</th><th>Assessment Status</th>
          <th className="num" aria-sort={sort === "score_asc" ? "ascending" : sort === "score_desc" ? "descending" : "none"}>
            <button type="button" className="bs-sort" title={`Sort by final score (${sortLabel})`}
              onClick={() => (onSort ?? setLocalSort)(nextScoreSort(sort))}>
              Final Score /50 <span aria-hidden="true">{sort === "score_asc" ? "▲" : sort === "score_desc" ? "▼" : "↕"}</span>
            </button>
          </th>
          <th>Classification</th><th>Quadrant</th><th className="num">Tab Switches</th>
          <th className="num">Full-Screen Exits</th><th>View</th>
        </tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.studentId}>
            <td className="mono">{r.displayId}</td>
            <td><button type="button" className="bs-name" onClick={() => ctx.openCandidate(r.studentId, tab)}>{r.fullName}</button> {r.testStudent && <TestBadge />}
              {r.email && <small>{r.email}</small>}</td>
            <td><StageDots stages={r.stages} /></td>
            <td>{statusText[r.status]}</td>
            <td className="num">{r.combined ?? "—"}</td>
            <td>{r.topClass ?? "—"}</td>
            <td><ClassBadge row={r} /></td>
            <td className="num">{r.tabSwitches}</td>
            <td className="num">{r.fullscreenExits}</td>
            <td><button type="button" className="bs-btn small" onClick={() => ctx.openCandidate(r.studentId, tab)}>View</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ Dashboard
function DashboardPage({ ctx }: { ctx: Ctx }) {
  const load = useCallback(() => adminRequest<PortalDashboard>("/portal/dashboard", ctx.token, { includeTests: ctx.includeTests }), [ctx.token, ctx.includeTests]);
  const { data, error } = useAdminData(load);
  const navigate = useNavigate();
  if (!data) return <><PageHead title="Dashboard" /><Loading error={error} /></>;
  const metrics = [
    ["Registered candidates", data.metrics.registered, "candidates"],
    ["Completed and classified", data.metrics.classified, "candidates?status=completed"],
    ["Pending Stage 3 evaluations", data.metrics.pendingStage3, "evaluation"],
    ["Pending retry requests", data.metrics.pendingRetries, "retries"],
  ] as const;
  const progress = [
    ["Stage 1 — Registration", data.progress.stage1], ["Stage 2 — Aptitude and Competency", data.progress.stage2],
    ["Stage 3 — Applied Learning", data.progress.stage3], ["Stage 4 — Personality and Professional", data.progress.stage4],
  ] as const;
  return (
    <>
      <PageHead title="Dashboard"><TestFilter ctx={ctx} /></PageHead>
      {!!data.testCount && <p className="bs-hint">Dashboard totals include {data.testCount} test students. They are excluded from emails and exports.</p>}
      <div className="bs-metrics">
        {metrics.map(([label, value, to]) => (
          <Link key={label} className="bs-card bs-metric" to={`${BASE}/${to}`}><span>{label}</span><strong>{value}</strong></Link>
        ))}
      </div>
      <div className="bs-grid-2">
        <section className="bs-card">
          <h2>Quadrant summary</h2>
          <QuadrantGrid counts={data.quadrants} onOpen={q => navigate(`${BASE}/classification?q=${q}`)} />
          <p className="bs-hint">Kept separate: {data.queues.awaitingEvaluation} awaiting Stage 3 evaluation · {data.queues.boundary} near a quadrant boundary.</p>
        </section>
        <section className="bs-card">
          <h2>Candidate progress</h2>
          {progress.map(([label, n]) => (
            <div key={label} className="bs-progress">
              <div><span>{label}</span><span>{n} / {data.progress.total}</span></div>
              <div className="bs-bar"><i style={{ width: `${data.progress.total ? (n / data.progress.total) * 100 : 0}%` }} /></div>
            </div>
          ))}
          <h2 className="bs-gap">Quick actions</h2>
          <div className="bs-actions">
            {ctx.can("codes") && <Link className="bs-btn" to={`${BASE}/codes`}>Generate Assessment Code</Link>}
            {ctx.can("evaluate") && <Link className="bs-btn" to={`${BASE}/evaluation`}>Evaluate Stage 3</Link>}
            <Link className="bs-btn" to={`${BASE}/retries`}>Review Retry Requests</Link>
            <Link className="bs-btn" to={`${BASE}/classification`}>View Quadrants</Link>
            <Link className="bs-btn" to={`${BASE}/candidates`}>View All Candidates</Link>
          </div>
        </section>
      </div>
      <section className="bs-card bs-gap">
        <div className="bs-head small"><h2>{data.testCount ? "Recent candidates and test students" : "Recent candidates"}</h2><Link to={`${BASE}/candidates`}>All candidates</Link></div>
        <CandidateTable rows={data.recent} ctx={ctx} empty="No candidates have registered yet." />
      </section>
    </>
  );
}
function QuadrantGrid({ counts, active, onOpen }: { counts: Record<Quadrant, number>; active?: string; onOpen: (q: Quadrant) => void }) {
  // Arrangement: top row −+ | ++, bottom row −− | +−.
  const order: Quadrant[] = ["MINUS_PLUS", "PLUS_PLUS", "MINUS_MINUS", "PLUS_MINUS"];
  return (
    <div className="bs-quadrants">
      {order.map(q => (
        <button key={q} type="button" className={"bs-quadrant " + quadrantMeta[q].cls} aria-pressed={active === q} onClick={() => onOpen(q)}>
          <span className="sym">{quadrantMeta[q].symbol}</span>
          <span>{quadrantMeta[q].name}</span>
          <strong>{counts[q]}</strong>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Candidates
function useCandidates(ctx: Ctx, query: object) {
  const key = JSON.stringify(query);
  const load = useCallback(() => adminRequest<CandidatePage>("/candidates", ctx.token, JSON.parse(key)), [ctx.token, key]);
  return useAdminData(load);
}
function CandidatesPage({ ctx }: { ctx: Ctx }) {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const status = params.get("status") ?? "all";
  const classification = params.get("class") ?? "all";
  const from = params.get("from") ?? "", to = params.get("to") ?? "";
  const page = Number(params.get("page") ?? 1);
  const sortParam = params.get("sort");
  const sort: ScoreSort = sortParam === "score_asc" || sortParam === "score_desc" ? sortParam : "";
  const set = (key: string, value: string) => setParams(p => { if (value && value !== "all") p.set(key, value); else p.delete(key); if (key !== "page") p.delete("page"); return p; });
  const { data, error } = useCandidates(ctx, {
    includeTests: ctx.includeTests, q: params.get("q") ?? "", status, classification, ...(from ? { from } : {}), ...(to ? { to } : {}), page, pageSize: 25,
    ...(sort ? { sort } : {}),
  });
  useEffect(() => {
    const t = setTimeout(() => { if ((params.get("q") ?? "") !== q) set("q", q); }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <PageHead title="Candidates">
        <TestFilter ctx={ctx} />
      </PageHead>
      <div className="bs-filters">
        <input type="search" placeholder="Search name, email or student ID" value={q} onChange={e => setQ(e.target.value)} aria-label="Search candidates" />
        <select value={status} onChange={e => set("status", e.target.value)} aria-label="Assessment status">
          <option value="all">All candidates</option><option value="completed">Completed</option>
          <option value="pending_evaluation">Pending evaluation</option><option value="incomplete">Incomplete</option>
          <option value="retry_requested">Retry requested</option><option value="registered">Registered only</option>
        </select>
        <select value={classification} onChange={e => set("class", e.target.value)} aria-label="Quadrant">
          <option value="all">All quadrants</option>
          {(Object.keys(quadrantMeta) as Quadrant[]).map(k => <option key={k} value={k}>{quadrantMeta[k].symbol} {quadrantMeta[k].name}</option>)}
          <option value="BOUNDARY">Near a boundary</option>
        </select>
        <span className="bs-dates">
          <label>From <input type="date" value={from} onChange={e => set("from", e.target.value)} /></label>
          <label>To <input type="date" value={to} onChange={e => set("to", e.target.value)} /></label>
        </span>
      </div>
      {!data ? <Loading error={error} /> : <>
        <p className="bs-muted">{data.total} candidate{data.total === 1 ? "" : "s"}</p>
        <CandidateTable rows={data.rows} ctx={ctx} sort={sort} onSort={next => set("sort", next)} />
        {pages > 1 && (
          <div className="bs-pager">
            <button type="button" className="bs-btn small" disabled={page <= 1} onClick={() => set("page", String(page - 1))}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button type="button" className="bs-btn small" disabled={page >= pages} onClick={() => set("page", String(page + 1))}>Next</button>
          </div>
        )}
      </>}
    </>
  );
}

// ------------------------------------------------------------------ Candidate profile (drawer)
const tabs = [["overview", "Scores"], ["registration", "Registration"], ["responses", "Responses"], ["claude", "Claude evaluation"], ["report", "Full report"],
  ["activity", "Activity"], ["retries", "Retries & history"]] as const;
function CandidateDrawer({ ctx, studentId, tab, setTab, close }: { ctx: Ctx; studentId: string; tab: string; setTab: (t: string) => void; close: (changed?: boolean) => void }) {
  const load = useCallback(() => adminRequest<CandidateDetail>("/candidates/" + encodeURIComponent(studentId), ctx.token), [ctx.token, studentId]);
  const { data, error } = useAdminData(load);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className="bs-drawer-backdrop" onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <aside className="bs-drawer" role="dialog" aria-modal="true" aria-label="Candidate profile">
        <div className="bs-drawer-head">
          <div>
            <h2>{data?.row.fullName ?? "Candidate"} {data?.row.testStudent && <TestBadge />}</h2>
            {data && <p className="bs-muted"><span className="mono">{data.row.displayId}</span> · {statusText[data.row.status]}{data.row.topClass && <> · {data.row.topClass}</>} · <ClassBadge row={data.row} /></p>}
          </div>
          <button type="button" className="bs-btn small" onClick={() => close()}>Close</button>
        </div>
        {!data ? <Loading error={error} /> : <>
          <div className="bs-tabs" role="tablist">
            {tabs.filter(([id]) => id === "claude" ? data.row.testStudent :
              !data.row.testStudent || (id !== "activity" && id !== "retries")).map(([id, label]) => <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
          </div>
          <div className="bs-drawer-body">
            {tab === "overview" && <ScoreProfile ctx={ctx} detail={data} />}
            {tab === "registration" && <Registration detail={data} />}
            {tab === "responses" && <Responses detail={data} />}
            {tab === "claude" && data.row.testStudent && <ClaudeEvaluation detail={data} />}
            {tab === "report" && (data.report ? <FullReport report={data.report} /> : <p>{statusLabels[data.reportStatus]}. The full report is generated once all four stages are complete and Stage 3 is evaluated.</p>)}
            {!data.row.testStudent && tab === "activity" && <ProctoringDetails adminKey={ctx.token} studentId={studentId} />}
            {!data.row.testStudent && tab === "retries" && <History detail={data} />}
            {!data.row.testStudent && ctx.can("delete") && <DeletionPanel ctx={ctx} detail={data} done={() => close(true)} />}
          </div>
        </>}
      </aside>
    </div>
  );
}

const emailText: Record<ResultEmailStatus["status"], string> = {
  not_ready: "Sent automatically when the report is ready.", sending: "Sending…", sent: "Sent",
  failed: "Not delivered", no_email: "No email address registered", not_configured: "Email sending is not set up on the server",
};
function ResultEmail({ ctx, detail }: { ctx: Ctx; detail: CandidateDetail }) {
  const [state, setState] = useState(detail.resultEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const to = state.to ?? (detail.registration.email as string | undefined) ?? "";
  return (
    <p className="bs-note bs-email">
      <span><strong>Results email:</strong> {emailText[state.status]}
        {state.status === "sent" && state.sentAt && <> to {to} on {new Date(state.sentAt).toLocaleString()}</>}
        {state.status === "failed" && state.error && <> ({state.error})</>}
        {error && <> · {error}</>}</span>
      {ctx.can("evaluate") && detail.report && state.status !== "no_email" &&
        <button type="button" className="bs-btn small" disabled={busy} onClick={async () => {
          setBusy(true); setError("");
          try { setState(await adminRequest<ResultEmailStatus>(`/candidates/${encodeURIComponent(detail.row.studentId)}/email-results`, ctx.token)); }
          catch (e) { setError((e as Error).message); }
          finally { setBusy(false); }
        }}>{busy ? "Sending…" : state.status === "sent" ? "Resend email" : "Send email"}</button>}
    </p>
  );
}

function ScoreProfile({ ctx, detail }: { ctx: Ctx; detail: CandidateDetail }) {
  const r = detail.report;
  const [selected, setSelected] = useState<string>();
  if (!r) return (
    <section>
      <p><strong>{statusLabels[detail.reportStatus]}.</strong> Scores are calculated by the server once all four stages are complete and Stage 3 has been evaluated.</p>
      <StageSummary detail={detail} />
    </section>
  );
  // All 20 parameters: the 19 that feed the categories plus Overall personality (P04), which is reported separately.
  const all = [...r.parameters, r.overallPersonality].sort((a, b) => a.id.localeCompare(b.id));
  const parameters = all.map(p => ({ id: p.id, name: p.name, score: p.score?.display ?? null }));
  return (
    <>
      <div className="bs-final">
        <div><span>Final score</span><strong>{r.combined ? `${r.combined.display} / 50` : "Not available"}</strong></div>
        <div><span>Classification</span><strong>{bestClasses(r.categories)?.names.join(" / ") ?? "—"}</strong>{bestClasses(r.categories) && <small>{bestClasses(r.categories)!.score} / 10</small>}</div>
        <div><span>Quadrant</span><ClassBadge row={{ reportStatus: r.classification.status, boundary: r.classification.boundary }} /></div>
        <div><span>Generated</span><strong>{new Date(r.generatedAt).toLocaleDateString()}</strong><small>{r.configVersion}</small></div>
      </div>
      {!detail.row.testStudent && <ResultEmail ctx={ctx} detail={detail} />}
      {r.classification.status === "NOT_CLASSIFIED_INSUFFICIENT" && <p className="bs-note">{r.classification.reasons.join(" ")}</p>}
      {r.classification.boundary && <p className="bs-note">Near a quadrant boundary: {r.classification.boundaryReasons.join("; ")}</p>}
      <div className="bs-grid-2">
        <section>
          <h3>Competency profile · 20 parameters</h3>
          <Radar parameters={parameters} selected={selected} select={setSelected} />
        </section>
        <section>
          <h3>Classification · 5 professional classes</h3>
          {r.categories.map(c => {
            const v = c.score ? Number(c.score.display) : null;
            return (
              <div key={c.name} className="bs-catbar">
                <div><span>{c.name}</span><strong>{c.score ? c.score.display : "Not scored"}</strong></div>
                <div className="bs-bar" title="Marks at 7.5 and 8.0"><i style={{ width: `${(v ?? 0) * 10}%` }} /><b style={{ left: "75%" }} /><b style={{ left: "80%" }} /></div>
              </div>
            );
          })}
          <h3 className="bs-gap">Personality traits (IPIP–HEXACO)</h3>
          <table className="bs-table compact">
            <tbody>{r.traits.map(t => <tr key={t.code}><td>{t.name}</td><td className="num">{t.score10?.display ?? "—"}</td><td className="bs-muted">{t.descriptiveOnly ? "descriptive" : ""}</td></tr>)}</tbody>
          </table>
        </section>
      </div>
      <h3>Parameter scores (out of 10)</h3>
      <table className="bs-table compact">
        <thead><tr><th>#</th><th>Parameter</th><th className="num">Score</th></tr></thead>
        <tbody>{all.map(p => (
          <tr key={p.id} className={selected === p.id ? "selected" : ""} onClick={() => setSelected(p.id)}>
            <td className="mono">{p.id.replace("P", "")}</td><td>{p.name}</td>
            <td className="num">{p.score ? p.score.display : <span className="bs-muted">Not scored</span>}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="bs-hint">{r.disclaimer}</p>
    </>
  );
}
function StageSummary({ detail }: { detail: CandidateDetail }) {
  return (
    <table className="bs-table compact">
      <thead><tr><th>Stage</th><th>Question set</th><th>Started</th><th>Submitted</th><th>Status</th></tr></thead>
      <tbody>{detail.attempts.map(a => (
        <tr key={a.stage}><td>Stage {a.stage}</td><td>{a.stage === 2 ? detail.sets.stage2 ?? "—" : a.stage === 3 ? detail.sets.stage3 ?? "—" : "—"}</td>
          <td>{when(a.startedAt)}</td><td>{when(a.submittedAt)}</td><td>{a.status}</td></tr>
      ))}</tbody>
    </table>
  );
}
function Registration({ detail }: { detail: CandidateDetail }) {
  return (
    <>
      <dl className="bs-dl">{Object.entries(detail.registration).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? "—"}</dd></div>)}</dl>
      <h3>Assessment progress</h3>
      {detail.attempts.length ? <StageSummary detail={detail} /> : <p>No assessment stage started.</p>}
    </>
  );
}
function ClaudeEvaluation({ detail }: { detail: CandidateDetail }) {
  const written = detail.stage3;
  if (!written) return <p>No written submission.</p>;
  return <>
    <h3>Stage 3 · Set {written.setId} · {written.score10?.display} / 10</h3>
    <p className="bs-muted">{written.ai.model} · {when(written.evaluatedAt)} · Read-only test result</p>
    {written.cases.map((c, index) => {
      const saved = c.saved;
      const approach = c.approaches.find(a => a.index === saved?.approachIndex);
      return <section className="bs-card bs-gap" key={c.id}>
        <h3>Case {index + 1} · {c.title} · {saved?.marks ?? "—"} / {c.marks}</h3>
        <p>{c.question}</p>
        <h4>Submitted answer</h4>
        {c.words === 0 ? <p>Unanswered. Zero marks, no Claude evaluation.</p> : <>
          <div className="student-answer">{c.response}</div>
          {saved && <>
            <h4>Claude evaluation</h4>
            {approach && <p>{approach.approach} · {approach.tier} · {approach.ceilingPercent}% ceiling</p>}
            <p>{saved.feedback}</p>
            <div className="bs-table-wrap"><table className="bs-table compact">
              <thead><tr><th>Criterion</th><th>Level</th><th>Marks</th><th>Reason</th></tr></thead>
              <tbody>{c.criteria.map((cr, i) => <tr key={cr.index}>
                <td>{cr.name} ({cr.weightPct}%)</td><td>{saved.levels[i]}/4</td>
                <td>{saved.criterionMarks[i]} / {cr.maxMarks}</td>
                <td>{saved.justifications?.[i] || "—"}</td>
              </tr>)}</tbody>
            </table></div>
          </>}
        </>}
      </section>;
    })}
  </>;
}

function Responses({ detail }: { detail: CandidateDetail }) {
  const s2 = detail.stage2;
  return (
    <>
      <h3>Stage 2 {detail.sets.stage2 && <small>· Set {detail.sets.stage2}</small>}</h3>
      {!s2 ? <p>Not started.</p> : <>
        <p>{s2.answered} answered · {s2.details.length - s2.answered} unanswered · {s2.details.filter(d => d.status === "correct").length} correct</p>
        <details><summary>All Stage 2 responses</summary>
          <table className="bs-table compact">
            <thead><tr><th>#</th><th>Question</th><th>Response</th><th>Key</th><th>Result</th></tr></thead>
            <tbody>{s2.details.map((d, i) => (
              <tr key={d.item.id}><td>{i + 1}</td><td>{d.item.stem}<small>{d.item.category}</small></td>
                <td>{d.response ? d.item.options.find(o => o.id === d.response)?.text ?? d.response : "—"}</td>
                <td>{d.item.options.find(o => o.id === d.correct)?.text ?? d.correct}</td><td>{d.status}</td></tr>
            ))}</tbody>
          </table>
        </details>
      </>}
      <h3>Stage 3 {detail.sets.stage3 && <small>· Set {detail.sets.stage3}</small>}</h3>
      {!detail.stage3 ? <p>Not submitted.</p> : <>
        <p>{detail.stage3.status === "evaluated" ? `Evaluated by ${detail.stage3.evaluatedBy ?? "—"} · score ${detail.stage3.score10?.display ?? "—"} / 10` : "Pending evaluation"}</p>
        {detail.stage3.cases.map((c, i) => (
          <details key={c.id}><summary>Case {i + 1} · {c.title} · {c.words} words{c.saved ? ` · ${c.saved.marks} of ${c.marks}` : ""}</summary>
            <div className="student-answer">{c.response || "Not answered"}</div>
          </details>
        ))}
      </>}
      <h3>Stage 4</h3>
      {!detail.stage4.length ? <p>Not started.</p> : (
        <details><summary>All Stage 4 responses ({detail.stage4.filter(r => r.answer).length} of {detail.stage4.length} answered)</summary>
          <table className="bs-table compact">
            <thead><tr><th>Part</th><th>Question</th><th>Answer</th></tr></thead>
            <tbody>{detail.stage4.map(r => <tr key={r.questionId}><td>{r.section}</td><td>{r.text}</td><td>{r.answer ?? "—"}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </>
  );
}
function History({ detail }: { detail: CandidateDetail }) {
  return (
    <>
      <h3>Retry requests</h3>
      {detail.retries.length ? <RetryTable rows={detail.retries} /> : <p>No retry requests.</p>}
      <h3>Administrative activity</h3>
      {detail.activity.length ? <AuditTable rows={detail.activity} /> : <p>No administrative actions recorded for this candidate.</p>}
    </>
  );
}

function DeletionPanel({ ctx, detail, done }: { ctx: Ctx; detail: CandidateDetail; done: () => void }) {
  const [mode, setMode] = useState<"" | "responses" | "remove">("");
  const [scope, setScope] = useState<"all" | 2 | 3 | 4>("all");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const id = detail.row.displayId;
  async function run() {
    setBusy(true);
    setMessage("");
    try {
      const path = `/candidates/${encodeURIComponent(detail.row.studentId)}/${mode === "remove" ? "remove" : "delete-responses"}`;
      await adminRequest(path, ctx.token, mode === "remove" ? { confirm } : { confirm, scope });
      done();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Deletion failed.");
      setBusy(false);
    }
  }
  return (
    <section className="bs-danger">
      <h3>Permanent deletion</h3>
      {!mode ? (
        <div className="bs-actions">
          <button type="button" className="bs-btn danger" onClick={() => setMode("responses")}>Delete Assessment Responses</button>
          <button type="button" className="bs-btn danger" onClick={() => setMode("remove")}>Remove Candidate Permanently</button>
        </div>
      ) : (
        <div>
          {mode === "responses" ? <>
            <p><strong>This permanently deletes assessment responses</strong> for the chosen stages, with their scores, Stage 3 evaluations, final report, activity logs, access-code uses and retry requests. The registration stays.</p>
            <label>Scope <select value={String(scope)} onChange={e => setScope(e.target.value === "all" ? "all" : Number(e.target.value) as 2 | 3 | 4)}>
              <option value="all">Stages 2, 3 and 4</option><option value="2">Stage 2 only</option><option value="3">Stage 3 only</option><option value="4">Stage 4 only</option>
            </select></label>
          </> : <p><strong>This permanently removes the candidate</strong>: registration, every assessment response, evaluation, score, report, activity log and retry request. They disappear from every list and count.</p>}
          <p>This cannot be undone. Database backups (if enabled on the hosting service) keep earlier copies until they expire. A record of who deleted what and when is kept, without any answers.</p>
          <label>Type <strong className="mono">{id}</strong> to confirm
            <input value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" /></label>
          {message && <p role="alert" className="bs-error">{message}</p>}
          <div className="bs-actions">
            <button type="button" className="bs-btn danger" disabled={busy || confirm.trim().toUpperCase() !== id} onClick={() => void run()}>
              {busy ? "Deleting…" : mode === "remove" ? "Remove candidate permanently" : "Delete responses permanently"}</button>
            <button type="button" className="bs-btn" onClick={() => { setMode(""); setConfirm(""); setMessage(""); }}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ Stage 3 evaluation
function EvaluationQueue({ ctx }: { ctx: Ctx }) {
  const navigate = useNavigate();
  return <div className="bs-legacy"><Queue adminKey={ctx.token} open={id => navigate(`${BASE}/evaluation/${id}`)} /></div>;
}
function EvaluationPage({ ctx }: { ctx: Ctx }) {
  const { attemptId = "" } = useParams();
  const navigate = useNavigate();
  return <div className="bs-legacy"><Evaluate adminKey={ctx.token} attemptId={attemptId} back={() => navigate(`${BASE}/evaluation`)} /></div>;
}

// ------------------------------------------------------------------ Classification
function ClassificationPage({ ctx }: { ctx: Ctx }) {
  const [params, setParams] = useSearchParams();
  const active = params.get("q") ?? "";
  const dash = useAdminData(useCallback(() => adminRequest<PortalDashboard>("/portal/dashboard", ctx.token, { includeTests: ctx.includeTests }), [ctx.token, ctx.includeTests]));
  const list = useCandidates(ctx, { includeTests: ctx.includeTests, classification: active || "all", pageSize: 100, ...(active ? {} : { status: "completed" }) });
  const choose = (q: string) => setParams(p => { p.set("q", q); return p; });
  const separate = [["AWAITING", "Pending Stage 3", dash.data?.queues.awaitingEvaluation], ["BOUNDARY", "Near a boundary", dash.data?.queues.boundary]] as const;
  const label = quadrantMeta[active as Quadrant] ? `${quadrantMeta[active as Quadrant].symbol} ${quadrantMeta[active as Quadrant].name}`
    : separate.find(s => s[0] === active)?.[1] ?? "All candidates with a quadrant";
  return (
    <>
      <PageHead title="Quadrants"><TestFilter ctx={ctx} /></PageHead>
      {!dash.data ? <Loading error={dash.error} /> : <>
        <QuadrantGrid counts={dash.data.quadrants} active={active} onOpen={choose} />
        <div className="bs-chips" role="group" aria-label="Separate queues">
          {separate.map(([key, text, n]) => key === "AWAITING"
            ? <Link key={key} className="bs-chip" to={`${BASE}/evaluation`}>{text} · {n}</Link>
            : <button key={key} type="button" className="bs-chip" aria-pressed={active === key} onClick={() => choose(key)}>{text} · {n}</button>)}
        </div>
        <p className="bs-hint">Rules: ++ all five categories ≥ 8; −− combined below 37.5; +− combined ≥ 37.5 and at least four categories ≥ 7.5; −+ combined ≥ 37.5 and three or fewer categories ≥ 7.5. Provisional prototype results, not admission or employment decisions.</p>
      </>}
      <h2>{label}</h2>
      {!list.data ? <Loading error={list.error} /> : <CandidateTable rows={list.data.rows} ctx={ctx} empty="No candidates in this group." />}
    </>
  );
}

// ------------------------------------------------------------------ Retries
const reasonText: Record<string, string> = {
  browser_closed: "Assessment closed accidentally", internet: "Internet problem", camera: "Camera failure", technical: "Technical error", other: "Other",
};
function RetryTable({ rows, decide }: { rows: RetryRequestView[]; decide?: (id: string, approve: boolean) => void }) {
  return (
    <div className="bs-table-wrap">
      <table className="bs-table">
        <thead><tr><th>Candidate</th><th>Student ID</th><th>Stage</th><th>Reason</th><th>Previous attempt</th><th>Monitoring</th><th>Requested</th><th>Status</th>{decide && <th />}</tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.id}>
            <td>{r.fullName}</td><td className="mono">{r.displayId}</td><td>Stage {r.stage}</td>
            <td>{reasonText[r.reason] ?? r.reason}{r.approximateTime && <small>Around {r.approximateTime}</small>}{r.details && <small>{r.details}</small>}</td>
            <td>{r.previousAttempt ? <>{r.previousAttempt.status}<small>started {when(r.previousAttempt.startedAt)}</small></> : "None"}</td>
            <td>{r.monitoring ? <small>{r.monitoring.tabSwitches} tab · {r.monitoring.fullscreenExits} full-screen</small> : "—"}</td>
            <td>{when(r.requestedAt)}</td>
            <td>{r.status}{r.decidedBy && <small>{r.decidedBy} · {when(r.decidedAt)}</small>}{r.decisionNote && <small>{r.decisionNote}</small>}</td>
            {decide && <td>{r.status === "pending" && <div className="bs-actions tight">
              <button type="button" className="bs-btn small primary" onClick={() => decide(r.id, true)}>Approve</button>
              <button type="button" className="bs-btn small" onClick={() => decide(r.id, false)}>Reject</button>
            </div>}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
const courseLabels: Record<CourseStatus, string> = { not_started: "Not started", enrolled: "Enrolled", completed: "Completed" };
function CoursePage({ ctx }: { ctx: Ctx }) {
  const load = useCallback(() => adminRequest<CourseStudent[]>("/course", ctx.token), [ctx.token]);
  const { data, error, setData } = useAdminData(load);
  const [filter, setFilter] = useState<CourseStatus | "all">("all");
  const [message, setMessage] = useState("");
  const count = (st: CourseStatus) => data?.filter(d => d.status === st).length ?? 0;
  async function update(row: CourseStudent, status: CourseStatus) {
    setMessage("");
    try {
      setData(await adminRequest<CourseStudent[]>(`/course/${encodeURIComponent(row.studentId)}/status`, ctx.token, { status }));
      setMessage(`${row.fullName}: ${courseLabels[status]}.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save the status."); }
  }
  const rows = (data ?? []).filter(d => filter === "all" || d.status === filter);
  return (
    <>
      <PageHead title="Personality Development Course" />
      <p className="bs-hint">Candidates whose Overall personality score is below 7.00 must complete the Personality Development Course. They are listed here automatically once their final report is generated, and their results email tells them about the course. Track each candidate's progress below.</p>
      {data && <div className="bs-metrics course-metrics">
        {([["all", "Required", data.length], ["not_started", "Not started", count("not_started")], ["enrolled", "Enrolled", count("enrolled")], ["completed", "Completed", count("completed")]] as const).map(([id, label, n]) =>
          <button key={id} type="button" className="bs-metric" aria-pressed={filter === id} onClick={() => setFilter(id)}><span>{label}</span><strong>{n}</strong></button>)}
      </div>}
      {message && <p role="status">{message}</p>}
      {!data ? <Loading error={error} /> : !rows.length ? <p className="bs-empty">{data.length ? "No candidates with this status." : "No candidate needs the course yet."}</p> : (
        <div className="bs-table-wrap">
          <table className="bs-table">
            <thead><tr><th>Student ID</th><th>Candidate</th><th>Overall personality</th><th>Focus areas</th><th>Results email</th><th>Course status</th><th>View</th></tr></thead>
            <tbody>{rows.map(row => (
              <tr key={row.studentId}>
                <td className="mono">{row.displayId}</td>
                <td>{row.fullName}<small>{row.email ?? "No email"}</small></td>
                <td><strong>{row.overallPersonality ?? "—"}</strong> / 10</td>
                <td>{row.focusAreas.length ? row.focusAreas.join(", ") : "—"}</td>
                <td>{row.emailed ? "Sent" : "Not sent"}</td>
                <td>
                  <select aria-label={`Course status for ${row.fullName}`} value={row.status} disabled={!ctx.can("evaluate")}
                    onChange={e => update(row, e.target.value as CourseStatus)}>
                    {(Object.keys(courseLabels) as CourseStatus[]).map(st => <option key={st} value={st}>{courseLabels[st]}</option>)}
                  </select>
                  {row.updatedAt && <small>{new Date(row.updatedAt).toLocaleDateString()} · {row.updatedBy}</small>}
                </td>
                <td><button type="button" className="bs-btn small" onClick={() => ctx.openCandidate(row.studentId)}>View</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function RetriesPage({ ctx }: { ctx: Ctx }) {
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const load = useCallback(() => adminRequest<RetryRequestView[]>("/retries", ctx.token, status === "all" ? {} : { status }), [ctx.token, status]);
  const { data, error, setData } = useAdminData(load);
  const [message, setMessage] = useState("");
  async function decide(id: string, approve: boolean) {
    const note = window.prompt(approve
      ? "Approve this retry? The earlier attempt is kept for audit and the candidate restarts this stage only. Optional note:"
      : "Reject this retry request? Optional note:", "");
    if (note === null) return;
    setMessage("");
    try {
      const rows = await adminRequest<RetryRequestView[]>(`/retries/${id}/${approve ? "approve" : "reject"}`, ctx.token, { note });
      setData(status === "all" ? rows : rows.filter(r => r.status === "pending"));
      setMessage(approve ? "Retry approved." : "Request rejected.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not record the decision.");
    }
  }
  return (
    <>
      <PageHead title="Retry Approvals">
        <div className="bs-chips">
          <button type="button" className="bs-chip" aria-pressed={status === "pending"} onClick={() => setStatus("pending")}>Pending</button>
          <button type="button" className="bs-chip" aria-pressed={status === "all"} onClick={() => setStatus("all")}>All requests</button>
        </div>
      </PageHead>
      <p className="bs-hint">Candidates request another attempt from a stage's page after an interruption. Nothing is approved automatically. Approving keeps the earlier attempt for audit, lets the candidate restart only that stage with a different question set (Stages 2 and 3), and withdraws the final report until it is recalculated.</p>
      {message && <p role="status">{message}</p>}
      {!data ? <Loading error={error} /> : data.length ? <RetryTable rows={data} decide={ctx.can("retries") ? decide : undefined} />
        : <p className="bs-empty">{status === "pending" ? "No pending retry requests." : "No retry requests yet."}</p>}
    </>
  );
}

// ------------------------------------------------------------------ Proctoring, activity, reports
function ProctoringPage({ ctx }: { ctx: Ctx }) {
  const { data, error } = useCandidates(ctx, { pageSize: 100 });
  const rows = data ? [...data.rows].sort((a, b) => (b.tabSwitches + b.fullscreenExits) - (a.tabSwitches + a.fullscreenExits)) : [];
  return (
    <>
      <PageHead title="Proctoring" />
      <p className="bs-hint">Camera preview stays on the student's device and is never recorded or uploaded, so no recordings exist. Tab switches, full-screen exits and camera interruptions are logged for Stages 2, 3 and 4. They never change scores or eliminate a candidate.</p>
      {!data ? <Loading error={error} /> : <CandidateTable rows={rows} ctx={ctx} tab="activity" />}
    </>
  );
}
function AuditTable({ rows }: { rows: AuditEntry[] }) {
  return (
    <div className="bs-table-wrap">
      <table className="bs-table compact">
        <thead><tr><th>When</th><th>Administrator</th><th>Action</th><th>Target</th><th>Outcome</th><th>Details</th></tr></thead>
        <tbody>{rows.map(a => (
          <tr key={a.id}><td>{when(a.at)}</td><td>{a.adminName}<small>{a.adminEmail}</small></td><td>{a.action}</td>
            <td className="mono">{a.target ?? "—"}</td><td>{a.outcome}</td><td>{a.details ?? ""}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
function ActivityPage({ ctx }: { ctx: Ctx }) {
  const [rows, setRows] = useState<AuditEntry[]>();
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);
  const loadPage = useCallback(async (before?: number) => {
    try {
      const page = await adminRequest<AuditEntry[]>("/audit", ctx.token, before ? { before } : {});
      setRows(r => before ? [...(r ?? []), ...page] : page);
      setMore(page.length === 100);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load activity."); }
  }, [ctx.token]);
  useEffect(() => { void loadPage(); }, [loadPage]);
  return (
    <>
      <PageHead title="Activity Logs" />
      <p className="bs-hint">Every sign-in, code, evaluation, retry decision, deletion and administrator change is recorded here.</p>
      {!rows ? <Loading error={error} /> : <>
        <AuditTable rows={rows} />
        {more && rows.length > 0 && <button type="button" className="bs-btn" onClick={() => void loadPage(rows[rows.length - 1].at)}>Load older entries</button>}
      </>}
    </>
  );
}
const SITE = "https://education-platform-iota-inky.vercel.app";
const LINKS: [string, string, string][] = [
  ["Student assessment link", `${SITE}/assessment-start-educational-assesment`, "Share this with students. It opens the instructions and Stage 1 registration."],
  ["Admin portal", `${SITE}/beyond-sure-admin-portal`, "For administrators and evaluators only. Do not share with students."],
  ["Website homepage", `${SITE}/`, "Public landing page. Nothing can be started from it."],
];
function LinksPage() {
  const [copied, setCopied] = useState("");
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(url); window.setTimeout(() => setCopied(""), 2000); } catch { setCopied(""); }
  };
  return (
    <>
      <PageHead title="Assessment Links" />
      <div className="bs-links">
        {LINKS.map(([name, url, note]) => (
          <section key={url} className="bs-card">
            <h2>{name}</h2>
            <p className="bs-hint">{note}</p>
            <div className="bs-link-row">
              <input readOnly value={url} aria-label={name} onFocus={e => e.target.select()} />
              <button type="button" className="bs-btn" onClick={() => copy(url)}>{copied === url ? "Copied" : "Copy link"}</button>
              <a className="bs-btn small" href={url} target="_blank" rel="noreferrer">Open</a>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Administrator management
function AdminsPage({ ctx }: { ctx: Ctx }) {
  const { data, error, setData } = useAdminData(useCallback(() => adminRequest<AdminUserRow[]>("/users", ctx.token), [ctx.token]));
  const [form, setForm] = useState({ name: "", email: "", role: "admin" as AdminRole });
  const [issued, setIssued] = useState<{ email: string; password: string }>();
  const [message, setMessage] = useState("");
  async function act(path: string, body: object = {}) {
    setMessage("");
    try {
      const result = await adminRequest<AdminUserRow[] | { users: AdminUserRow[]; oneTimePassword: string; email: string }>(path, ctx.token, body);
      if (Array.isArray(result)) setData(result);
      else { setData(result.users); setIssued({ email: result.email, password: result.oneTimePassword }); }
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The change failed.");
      return false;
    }
  }
  return (
    <>
      <PageHead title="Administrator Management" />
      {issued && (
        <div className="bs-card bs-issued" role="status">
          <p><strong>One-time password for {issued.email}</strong></p>
          <p className="mono bs-password">{issued.password}</p>
          <p>Share it privately. It is shown only once and must be changed at the first sign-in.</p>
          <button type="button" className="bs-btn small" onClick={() => setIssued(undefined)}>Done</button>
        </div>
      )}
      <section className="bs-card">
        <h2>Add administrator</h2>
        <form className="bs-inline-form" onSubmit={async e => { e.preventDefault(); if (await act("/users/create", form)) setForm({ name: "", email: "", role: "admin" }); }}>
          <label>Name<input required value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></label>
          <label>Email<input type="email" required value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></label>
          <label>Role<select value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value as AdminRole }))}>
            {adminRoles.map(r => <option key={r} value={r}>{adminRoleLabels[r]}</option>)}</select></label>
          <button className="bs-btn primary">Create with one-time password</button>
        </form>
        <p className="bs-hint">Super Admin: everything, including deletion and administrator management. Administrator: everything except those. Evaluator: view candidates and evaluate Stage 3.</p>
      </section>
      {message && <p role="alert" className="bs-error">{message}</p>}
      {!data ? <Loading error={error} /> : (
        <div className="bs-table-wrap bs-gap">
          <table className="bs-table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>{data.map(u => (
              <tr key={u.id}>
                <td>{u.name}{u.id === ctx.admin.id && <small>You</small>}</td><td>{u.email}</td>
                <td><select value={u.role} disabled={u.id === ctx.admin.id} aria-label={`Role for ${u.email}`}
                  onChange={e => void act(`/users/${u.id}/update`, { role: e.target.value })}>
                  {adminRoles.map(r => <option key={r} value={r}>{adminRoleLabels[r]}</option>)}</select></td>
                <td>{u.disabled ? "Disabled" : u.mustChangePassword ? "Password change pending" : "Active"}</td>
                <td>{when(u.lastLoginAt)}</td>
                <td>{u.id !== ctx.admin.id && <div className="bs-actions tight">
                  <button type="button" className="bs-btn small" onClick={() => void act(`/users/${u.id}/update`, { disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</button>
                  <button type="button" className="bs-btn small" onClick={() => { if (window.confirm(`Issue a new one-time password for ${u.email}? Their current password and sessions stop working.`)) void act(`/users/${u.id}/reset-password`); }}>Reset password</button>
                </div>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ Settings
function SettingsPage({ ctx, setAdmin }: { ctx: Ctx; setAdmin: (a: AdminSessionView) => void }) {
  return (
    <>
      <PageHead title="Settings" />
      <div className="bs-grid-2">
        <section className="bs-card">
          <h2>Your account</h2>
          <p>{ctx.admin.name} · {ctx.admin.email} · {adminRoleLabels[ctx.admin.role]}</p>
          <h3>Change password</h3>
          <ChangePassword token={ctx.token} onChanged={setAdmin} />
        </section>
        {ctx.can("testing") && <section className="bs-card bs-legacy"><TesterTools adminKey={ctx.token} /></section>}
      </div>
    </>
  );
}

export type { FinalReport };
