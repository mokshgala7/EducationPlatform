import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { InstitutionalHeader } from "../components";
import { apiUrl, assessmentKey } from "../api";

export async function fetchReview<T>(path: string, key: string, body = {}, needsSession = true): Promise<T> {
  const token = needsSession ? await assessmentKey() : null;
  const response = await fetch(apiUrl(path), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Stage4-Review-Key": key,
      ...(token ? { "Idempotency-Key": token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "Could not load developer review.");
  return data;
}

export function DeveloperReview<T>({ title, load, render }: {
  title: string;
  load: (key: string) => Promise<T>;
  render: (data: T, key: string) => ReactNode;
}) {
  const [key, setKey] = useState("");
  const [review, setReview] = useState<{ data: T; key: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (review) return <>{render(review.data, review.key)}</>;
  return (
    <>
      <h1>{title}</h1>
      <form onSubmit={async event => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
          setReview({ data: await load(key), key });
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not load developer review.");
        } finally {
          setKey("");
          setBusy(false);
        }
      }}>
        <label className="stage4-key">Developer review key
          <input type="password" value={key} onChange={event => setKey(event.target.value)} required />
        </label>
        <button className="dark-btn" disabled={busy}>Open review</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function SubmissionConfirmation<T>({ stage, path, nextStagePath, render }: {
  stage: number;
  path: string;
  nextStagePath: string;
  render: (data: T) => ReactNode;
}) {
  const [review, showReview] = useState(false);
  return (
    <div className="exam">
      <InstitutionalHeader home />
      <main className="exam-document">
        {review ? (
          <>
            <p><button className="return-link" type="button" onClick={() => showReview(false)}>Back to submission confirmation</button></p>
            <DeveloperReview title={`Stage ${stage} Developer Review`}
              load={key => fetchReview<T>(path, key)} render={render} />
          </>
        ) : (
          <>
            <h1>Stage {stage} submitted</h1>
            <div className="submission-actions">
              <Link className="dark-btn" to={nextStagePath}>Go to Stage {stage + 1}</Link>
              <button type="button" className="back-to-home" onClick={() => showReview(true)}>Developer review</button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
