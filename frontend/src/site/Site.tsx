import { Link } from "react-router-dom";
import { proctoringNotice, stage4Sections } from "@bfsi/validation";
import "./site.css";

export function BeyondSureLogo({ className = "bs-logo" }: { className?: string }) {
  return <img className={className} src="/assets/beyondsure-logo.webp" width={402} height={89} alt="BeyondSure — Click. Cover. Relax." />;
}

/** Route A: a passive landing page. Nothing on it can be acted on. */
export function Home() {
  return (
    <div className="bs-site">
      <main className="bs-home">
        <BeyondSureLogo />
        <h1>BeyondSure Educational Platform</h1>
        <p>Assessments are accessed through an authorised assessment link shared by the BeyondSure assessment team.</p>
      </main>
    </div>
  );
}

const stage4Minutes = stage4Sections.reduce((total, s) => total + s.minutes, 0);
const stages = [
  ["Stage 1", "Registration", "Your personal, contact and education details.", "Untimed"],
  ["Stage 2", "Aptitude and Competency Assessment", "50 questions on reasoning, business and financial acumen, and workplace behaviour. Includes two short memory items.", "35 minutes"],
  ["Stage 3", "Applied Learning Assessment", "3 written case studies. Read short financial concepts and apply them to practical situations.", "20 minutes"],
  ["Stage 4", "Personality and Professional Assessment", `93 questions in four timed parts: ${stage4Sections.map(s => `${s.name} (${s.minutes} min)`).join(", ")}.`, `${stage4Minutes} minutes`],
] as const;

/** Route B: the student entry page shown before Stage 1. */
export function AssessmentStart() {
  return (
    <div className="bs-site">
      <header className="bs-site-head"><BeyondSureLogo /></header>
      <main className="bs-entry">
        <h1>Educational Assessment</h1>
        <p className="bs-lead">The assessment has four stages, taken in order. Read the instructions below before you begin.</p>
        <section aria-labelledby="overview">
          <h2 id="overview">Assessment overview</h2>
          <table className="bs-table">
            <thead><tr><th>Stage</th><th>Assessment</th><th>What it involves</th><th>Duration</th></tr></thead>
            <tbody>{stages.map(([stage, name, text, time]) => (
              <tr key={stage}><td><strong>{stage}</strong></td><td>{name}</td><td>{text}</td><td>{time}</td></tr>
            ))}</tbody>
          </table>
        </section>
        <section aria-labelledby="rules">
          <h2 id="rules">Instructions and rules</h2>
          <ul>
            <li>Stages 2 and 3 open with an assessment code from the assessment team. Enter it when asked.</li>
            <li>Timers are set by the server. They keep running if you refresh, lose your connection or leave the page, and each stage is submitted automatically when its time ends.</li>
            <li>Answers are saved automatically as you work. If you refresh or reconnect, you return to where you were.</li>
            <li>Work on your own, in one browser tab, without outside help.</li>
            <li>Right-click, copy, cut and paste are turned off while a stage is in progress. Type your answers yourself.</li>
            <li>If a technical problem interrupts a stage, you can request another attempt from that stage's page. An administrator reviews each request.</li>
          </ul>
        </section>
        <section aria-labelledby="optional">
          <h2 id="optional">Optional-answer policy</h2>
          <p>You may skip any question. Before you submit, you are told how many questions are unanswered and can choose to go back or submit anyway. Unanswered questions are not treated as evidence of any quality, but too many skipped questions can make your results less complete.</p>
        </section>
        <section aria-labelledby="monitoring">
          <h2 id="monitoring">Camera and activity monitoring</h2>
          <ul>{proctoringNotice.map(line => <li key={line}>{line}</li>)}</ul>
          <p>You agree to this notice separately at the start of Stages 2, 3 and 4.</p>
        </section>
        <section aria-labelledby="privacy">
          <h2 id="privacy">Privacy and consent</h2>
          <p>Your registration details, answers, timings and activity counts are stored to evaluate your assessment and produce your results. They are used only by the BeyondSure assessment team. Your camera feed is never recorded, uploaded or stored. After all stages are evaluated you can see your 20 competency scores on the results page.</p>
          <p>By starting Stage 1 you agree to this use of your information.</p>
        </section>
        <div className="bs-start">
          <Link className="bs-button" to="/stage-1">Start Stage 1</Link>
        </div>
      </main>
    </div>
  );
}
