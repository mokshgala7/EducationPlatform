# Kunal Sir's Educational Platform

## Routes

| Path | Page |
| --- | --- |
| `/` | Passive BeyondSure homepage: logo, platform name and a note that assessments open from an authorised link. Nothing on it can be clicked. |
| `/assessment-start-educational-assesment` | Student entry page (spelling as specified): four-stage overview, rules, durations, optional-answer policy, camera and activity notice, privacy and a **Start Stage 1** button. |
| `/stage-1`, `/stage-2`, `/stage3`, `/stage-4`, `/results` | The assessment stages and the student's 20-parameter radar results. |
| `/beyond-sure-admin-portal` | BeyondSure admin portal (sign-in required). |

All routes work when opened directly or refreshed (`frontend/vercel.json` rewrites to the app).

Stage 1 collects student details and records a server-issued screening decision. Use fictional data in this unauthenticated prototype. The supplied college crest is in `frontend/public/assets`. Stage 2 provides a 35-minute assessment and server-scored report. Stage 3 gives students a 20-minute applied financial learning assessment with written case responses. Students open the assessment entry page, start Stage 1 (registration) and then continue to Stage 2. Stages open in sequence on submission outside direct prototype mode. After all four stages and the Stage 3 evaluation, students see a 20-parameter radar chart at `/results`; category scores, the combined score and the classification stay in the admin portal.

## Run locally

Use Node.js 22.12 or newer and npm. From the repository root, install the locked workspaces and create local configuration files on a fresh checkout.

```sh
npm ci
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.development.local
```

Set `MONGODB_URI` in `backend/.env` to your dedicated demo database connection string. For an existing local MongoDB server, an example is `mongodb://127.0.0.1:27017/bfsi_demo`. Set `FRONTEND_URL` to the exact browser origin. Keep the port in the frontend API URL aligned with the backend port. Run each command in a separate terminal.

```sh
npm run dev:api
npm run dev:web
```

To open any stage directly in a prototype, start the API with `PROTOTYPE_DIRECT_STAGE_ACCESS=true`. Stages 2–4 then use a fictional identity saved in the current browser, so each assessment can start independently and resume on refresh. Stage 1 still accepts its own form submissions. Use a dedicated demo database.

To proxy local browser requests through Vite, run the frontend with `LOCAL_SCREENING_API=http://127.0.0.1:5000 VITE_API_BASE_URL=/api/v1 npm run dev:web`.

Open the URL printed by Vite. The default example uses localhost on ports 5173 and 5000. For Stage 2, use an Atlas cluster or a local replica set. Local port and connection settings belong in the ignored environment files.

## Project layout

| Path | Responsibility |
| --- | --- |
| frontend/src/App.tsx | Registration flow, conditional qualifications, screening decisions and routing |
| frontend/src/admin/Portal.tsx and portal.css | BeyondSure admin portal: sign-in, dashboard, candidates, codes, Stage 3 evaluation, classification, retries, proctoring, activity log, reports, administrator management and settings |
| frontend/src/admin/Admin.tsx | Reused pieces: full final report, Stage 3 evaluation queue and level-based marking |
| frontend/src/site/Site.tsx | Passive homepage and the student entry page |
| backend/src/admin/ | Administrator accounts, sessions and roles (`auth.ts`), activity log (`audit.ts`), portal data and permanent deletion (`portal.ts`), routes and the `admin:create` command |
| backend/src/retries.ts | Student retry requests and administrator approvals |
| backend/src/scoring/ | Unified competency framework: exact rational arithmetic, scoring engine, configuration loader and automatic final reports |
| frontend/src/components.tsx and styles.css | Institutional header, stage indicator, common form controls and responsive design tokens |
| frontend/src/api.ts | Configured HTTP client, timeout and API errors |
| shared/src/index.ts | Typed submission contract and validation at both boundaries |
| backend/src/app.ts | Versioned API, replay handling, correction policy and error responses |
| backend/src/student.ts | Mongoose student model and unique indexes |
| backend/src/eligibility.ts | Screening configuration validation and eligibility decisions |
| backend/src/server.ts | Database readiness, index initialization and HTTP startup |
| frontend/vercel.json and render.yaml | Frontend SPA deployment and backend service configuration |
| frontend/src/assessment | Instructions, timed workspace, diagrams, review grid, autosave and printable report |
| backend/src/assessment | Versioned bank, transactional reservations, scoped attempt API, expiration and ranking services |
| shared/src/assessment.ts | Examination view contracts and marking blueprint |
| backend/scripts | Reproducible PDF import and vector diagram generation |
| tests | Business rules, persistence, failure handling and browser checks |

The student document stores separate academic qualifications and a versioned Stage 1 result. Stage 2 uses separate collections for versioned questions, attempts, stimuli and cohorts. The student retains a compact attempt summary. Historical records from earlier scoring revisions are preserved unchanged.

## Enrollment

Every valid Stage 1 enrollment opens Stage 2, regardless of school marks or graduation completion. After submitting Stage 2 or Stage 3, candidates can continue to the next stage. Stage 4 displays a submission confirmation.

Registration collects full name, date of birth (age is calculated on the server; there is no age limit, only a real date that is not in the future), gender, email, mobile number, city, state, college or university, degree (BBA, MBA or Other with its name), specialisation, graduation year, current status, roll number and school and degree marks. A second registration with the same email address or mobile number from a different browser is refused. Registration is untimed and unscored, and there is no discount or fee calculation. There are no developer review pages; administrators see registrations and scores in the admin portal.

## Access codes (Stages 2 and 3)

Students start Stage 2 and Stage 3 by entering an assessment code. In the admin dashboard, **Access codes** generates a code for a stage and question set (A, B or C); the code fixes the set. A code is valid for two hours, can be shared across devices, and each device and each student can start only one attempt with it. Refreshing or reconnecting resumes the existing attempt without using the code again. Expired or revoked codes cannot start new attempts, but students who started earlier finish their normal time. All checks run on the server. The device rule uses a random token kept in the browser's local storage; clearing browser data or switching browsers creates a new device, so it is a best-effort control, not a guarantee. Admins see each code's status, expiry, use count and linked students, and can revoke active codes.

## Temporary testing aids

Correct answers, expected Stage 3 answers and the autofill buttons are kept for prototype testing, behind a central server flag. They are available only when the API runs with `TESTING_MODE=true` **and** the request carries a tester key (`TESTER_KEYS`), the service key, or the session of a signed-in Super Admin or Administrator. An administrator turns them on for one browser tab from **Settings → Tester tools** in the portal. Ordinary students never receive answer keys or autofill, and testing mode is off unless set. Testers can also start a stage without a code by choosing a set. To remove the aids later, leave `TESTING_MODE` unset.

## Admin portal, accounts and roles

Administrators sign in at `/beyond-sure-admin-portal` with an email and password. Passwords are stored as one-way scrypt hashes. Sessions last at most 8 hours and end after 60 minutes without activity; sign-in is limited to 10 attempts a minute per address, and an account locks for 15 minutes after 5 wrong passwords. New accounts and password resets get a one-time password that must be changed at the first sign-in.

| Role | Can |
| --- | --- |
| Super Admin | Everything, including permanent deletion and administrator management |
| Administrator | Everything except deletion and administrator management |
| Evaluator | View candidates and evaluate Stage 3 |

Create the first account (or issue a new one-time password for an existing one) against the database the API uses:

```sh
npm run build -w backend
npm run admin:create -w backend -- someone@example.com "Full Name" super_admin
```

Further accounts are managed in **Administrator Management**. Every sign-in, code, evaluation, retry decision, deletion and account change is written to the **Activity Logs** (`adminAuditLogs`). `STAGE4_REVIEW_KEYS` still works as a service key (acting as a Super Admin) for scripts and automated tests; leave it unset in production unless a script needs it.

**Retries.** After an interruption a student can request another attempt from a stage's page. Nothing is approved automatically. Approval keeps the earlier attempt in `archivedAttempts`, withdraws the final report, and lets the student restart only that stage with the same question set and attempt ID (no new code); the report is recalculated once the replacement is complete. Rejections are recorded too.

**Permanent deletion** (Super Admin only) needs the candidate ID typed to confirm. *Delete Assessment Responses* removes the chosen stages' attempts, evaluations, reports, activity logs, code uses and retry requests and keeps the registration; *Remove Candidate Permanently* also removes the registration. Both run in one transaction and leave a marker in `deletionAuditMarkers` (who, what, when, outcome — no answers). Database backups kept by the hosting service are outside this deletion and expire on their own schedule.

## API and persistence

- GET `/api/v1/health` returns a minimal readiness status. Startup waits for MongoDB and unique indexes.
- POST `/api/v1/stage1/submit` accepts JSON with the fields defined in the shared schema and a random UUIDv4 in the `Idempotency-Key` header. A new record returns 201. Replays and accepted corrections return 200.
- A unique index on college and normalized roll number prevents duplicates. Original roll numbers retain leading zeros. The database stores a hash of the random key. An exact replay returns the saved decision. The original form can correct an ineligible submission with that key. A different key cannot overwrite a record with the same roll number.
- The form keeps entries in memory. After a successful decision, the browser keeps the random key locally for Stage 2 access and recovery. A later submission replaces or clears access for that browser profile. Refreshing or closing the page loses the ability to correct that submission. Each new demo participant should use a fresh fictional roll number.
- Invalid fields return 422, conflicts return 409, rate limits return 429, and storage or screening configuration outages return 503. The backend accepts bounded JSON with explicit scalar fields, restricts browser CORS origins and emits security headers. There is no student lookup or listing route. The per-process rate limiter is intended for a single prototype API instance.

## Deployment

1. Create an Atlas project and cluster for the demonstration. Create a database user with readWrite access scoped to the demo database. In Connect, select the Node.js driver and copy its SRV connection string. Set the database name in the URI path and percent-encode special characters in the credentials. The API creates the collection and indexes at startup. [Atlas connection guide](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/)
2. Create the Render web service from the root blueprint. Store the URI in its secret `MONGODB_URI` environment variable. Set `FRONTEND_URL` to the exact HTTPS Vercel origin. Multiple explicitly approved origins can be comma-separated. In Render's Connect menu, copy the service's outbound IP ranges to the Atlas project network access list. For local Atlas development, add your developer IP separately. [Render outbound addresses](https://render.com/docs/outbound-ip-addresses)
3. Render builds with `npm ci --include=dev && npm run build -w shared && npm run build -w backend` and starts with `npm start -w backend`. The API uses Render's port. Check that `/api/v1/health` returns HTTP 200.
4. Import the repository into Vercel, select the `frontend` root directory and enable inclusion of source files outside that directory for the shared workspace. Use the root npm lockfile. Set `VITE_API_BASE_URL` to the HTTPS Render origin followed by `/api/v1`, then build or redeploy. The frontend project configuration builds the shared package first and rewrites client routes to the SPA. [Vercel monorepo guide](https://vercel.com/docs/monorepos)
5. Upload the private runtime files to the Render service as **Secret Files** (Environment → Secret Files), never to the repository: `bfsi-scoring-config-r3.json` and `stage4-bank-r3.json`. Render serves them at `/etc/secrets/<name>`. Set `SCORING_CONFIG_PATH=/etc/secrets/bfsi-scoring-config-r3.json` and `STAGE4_BANK_PATH=/etc/secrets/stage4-bank-r3.json`. Without them the API still starts, but Stage 4 falls back to synthetic demo questions and no final reports are generated. The Stage 2 and Stage 3 banks are seeded into the database from a trusted machine and are not needed on Render.
6. On the deployed frontend, submit one fresh fictional record and inspect the demo database using Atlas Data Explorer. Verify its institution, original roll number, rule version and decision. Refresh the Stage 2 assessment to check SPA routing.

## Verification

```sh
npm run build
npm test
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' TEST_STAGE3=true TEST_STAGE4=true node tests/stage2-browser.cjs
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node tests/admin-browser.cjs
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node tests/proctoring-browser.cjs
node tests/browser.cjs
```

The database integration test creates and removes a randomly named test database on the supplied server. Use a disposable local MongoDB replica set with permission to create that database. Without the variable, the persistence test is skipped. The browser check needs Google Chrome and a running frontend and API using the default academic rules. Override its default URL with `TEST_FRONTEND_URL`. Each browser run creates one fictional demo submission.

Both production builds and all 142 Node tests passed with the private banks, the Revision 3 scoring configuration and an isolated MongoDB replica set. `tests/scoring.test.cjs` holds the 80 scoring-framework validation checks (V-01 to V-80). `tests/proctoring.test.cjs` and `tests/proctoring-browser.cjs` cover camera monitoring and activity logging; the browser test uses Chrome's fake camera. `tests/workflow.test.cjs` covers registration, access codes, testing-aid gating, student results and the pilot export. `tests/report.test.cjs` and `tests/admin-browser.cjs` drive fictional students through all four stages, Stage 3 level evaluation, automatic report generation and the dashboard. The Stage 2 browser test exercises the complete flow with a fictional student, including the undergraduate gate, both timed exposures, question controls, review, refresh recovery, and automatic scoring. It checks horizontal overflow and panel/footer boundaries at widths of 320, 390, 768, 1024 and 1366 pixels. Its expiry fixture shortens only the deadline of its private test record. For full coverage, supply the private bank and the local test URI. Tests requiring absent inputs are reported as skipped.

To include the Stage 3 browser flow, add `TEST_STAGE3=true TEST_MANUAL_SUBMISSION=true` to the browser command and seed with both local bank files available.

The local API has connected to Atlas. Vercel and Render production deployments require their respective environment variables and provider-side verification.

## Stage 2 deployment

Point Vercel and Render at the same main branch. Vercel uses root directory `frontend` with external workspace sources enabled, and Render uses the repository root. Set the API URL in Vercel before building and the exact Vercel origin in Render. Set the Atlas URI only in the backend service. The frontend requires HTTPS or localhost for its session key generation.

The evaluator bank is private. For a fresh database, run the importer locally with Poppler on PATH, then seed from a trusted backend environment. Existing databases need this operation once per bank version. MongoDB transactions require Atlas or a replica set.

```sh
python3 backend/scripts/import-bank.py /path/to/evaluator.pdf
npm run build
npm run seed:assessment -w backend
```

The seed validates all three sets and leaves existing questions, attempts and reservations intact. Public Git contains the importer and scalable diagrams. It excludes the evaluator PDF, generated bank, database exports, local environment files and credentials. Keep the seed input private.

Answers are shown only to testers (see Temporary testing aids); `SHOW_PROTOTYPE_ANSWERS` is no longer used. The timer is 35 minutes. Students may also submit early from Check Your Work. A 15-second reconciliation sweep and on-access checking finalise expired work. During a Render cold stop, expiration remains authoritative and finalisation resumes at wake-up.

Stage 2 has no separate score out of 1,500, qualification threshold, ranking or elimination. Every submitted student continues to Stage 3. Difficulty marks (20/40/60) are kept only as internal weights in the competency framework. The legacy `QUALIFICATION_MODE` and `TOP_N_LIMIT` settings are ignored. Use a fresh `ASSESSMENT_COHORT` for each campaign. `npm run close:cohort -w backend` closes the cohort to new attempts. Independent banks of 100 numbers and 100 words are allocated without replacement, so **one cohort admits at most 100 Stage 2 attempts** with the default setting. Exhaustion blocks new starts; expand the pool with additional unique available records before admitting more students. Explicitly setting `MEMORY_POOL_EXHAUSTION=new_cycle` permits reuse after all active entries of a type have been allocated. The original value and cycle stay on each attempt.

Sessions use an opaque browser key, whose hash is stored server-side. The key persists in this browser profile for assessment recovery. Use fictional data and a separate browser profile per demo student on shared devices.

## Stage 3 content and evaluation

Copy the supplied question JSON to `backend/private/stage3.json`. That path is ignored by Git.

```sh
npm run build
npm run seed:stage3 -w backend
```

The seed validates all nine cases and creates versioned questions, including the rubric and alternative-answer guidance. Each set contains three cases and 1,500 available marks. The supplied JSON was checked against the corresponding PDF for every case stem, theory paragraph, model answer, expected elements and explanation. The PDF and JSON agree on the duration and per-case marks. Stage 3 opens after Stage 2 submission. Set selection is independent of Stage 2. `STAGE3_SET_POLICY=random` enables server assignment for future starts. Existing attempts keep their set and deadline.

The 100-word minimum is advisory. The Stage 3 review page supports early submission. The deadline still submits stored responses automatically. The completion report opens Stage 4 once Stage 3 has been submitted. The evaluation status remains pending, and answered items have null marks until graded. Model answers are only included in active data when `SHOW_PROTOTYPE_ANSWERS` is enabled. The protected review shows the Stage 3 score out of 10 and the learning-ability and critical-thinking components. No Stage 3 selection decision is made.

Evaluators use the admin portal (**Stage 3 Evaluation**); the signed-in administrator is recorded as the evaluator. For each answered case, the evaluator selects the approach the student took and one level for each of the five criteria: 4 Excellent, 3 Good, 2 Satisfactory, 1 Poor or 0 Incorrect. The criteria are selection of solution 30%, understanding 20%, reasoning 20%, practical implementation 20% and risk awareness 10%. The server computes the marks. Each approach carries a ceiling of 100%, 80%, 60%, 30% or 0% of the case marks. Re-evaluation keeps the earlier evaluation in `evaluationHistory`.

An authorised operator can also load a privately stored evaluation using `npm run evaluate:stage3 -w backend -- /path/to/evaluation.json`. The file contains `attemptId`, `method` and `lines`. Each line has `questionId`, `approachIndex` and `levels` (five levels from 0 to 4, in rubric order) and may include `feedback`. Top-level `evaluator`, `feedback`, `strengths` and `improvements` are optional. Typed numeric marks are no longer accepted. There is no public score-editing endpoint.

New Stage 2 attempts last 35 minutes. Existing deadlines and historical option IDs are preserved. New attempts store stable option IDs independently of displayed letters. The private question bank and URI are excluded from Git.

## Stage 4 bank

Stage 4 opens after Stage 3 submission. The pending written evaluation does not delay access. Each attempt has one set of 93 questions and four independently timed sections totalling 35 minutes. The API stores assigned order, answers and deadlines, and produces a descriptive profile. Stage 4 has no pass mark, selection criterion or webinar eligibility.

Section A uses 60 statements selected from the public-domain IPIP–HEXACO scales (ipip.ori.org), 10 per trait with their original IPIP keying. It is a customised selection, not the HEXACO-60. The Stage 4 page shows the IPIP acknowledgement and a source link. The Revision 3 bank is read from `backend/private/stage4-bank-r3.json` by default, or from `STAGE4_BANK_PATH`. Without it, the backend serves a synthetic demonstration bank that cannot be scored. Setting `STAGE4_INTERNAL_ACCESS_KEY` optionally requires an access key before the bank is served. Attempts record their bank version, and attempts on the superseded HEXACO-60 bank are kept but not scored.

Include `TEST_STAGE4=true` with the Stage 3 browser check to exercise submission and review. Set `TEST_STAGE4_BANK` to override the private bank path used by `npm test`.

## Unified competency framework and administrator dashboard

The scoring configuration is private and server-side: `backend/private/scoring/bfsi-scoring-config-r3.json` by default, or `SCORING_CONFIG_PATH`. Revision 2 is kept beside it. The configuration maps every question to the 20 competency parameters and defines stage weights, five category formulas and classification rules. Scores use exact rational arithmetic. Displays truncate to two decimal places, and classification uses the exact values.

The final report is generated automatically once Stages 2, 3 and 4 are submitted and Stage 3 has been evaluated. Each set of inputs produces one stored report version in `finalReports`; earlier versions are kept. The admin portal shows four clickable quadrants (−+ and ++ on top, −− and +− below) with student counts, and each candidate's profile shows the 20-parameter radar, the five category bars, the score out of 50, the classification, evidence confidence and the configuration version. Students who are in progress, awaiting Stage 3 evaluation, low-confidence or lacking evidence are listed separately. Classifications are provisional prototype outputs, not admission or employment decisions.

## Camera and activity monitoring (Stages 2–4)

Before each of Stages 2, 3 and 4 the student reads a short notice, agrees, and turns on the camera; the stage cannot start without a working camera. During the stage a small live preview sits in the stage header. **The camera feed stays in the student's browser: it is never recorded, uploaded or stored**, and audio is never requested. The preview is a visible deterrent only, as on the Hiring Website.

The browser logs, per stage and attempt:

- **Leaving the assessment window.** A tab switch, minimising the browser or focusing another window counts once, even though browsers fire several signals. Each absence stores its start time, end time, duration and cause. On return the student sees a warning with the count; the timer keeps running.
- **Camera interruptions.** Disconnection, permission revocation or a camera that stops sending video is logged with its start time and how long the camera was off. A Reconnect camera button appears.
- **Full-screen exits.** Starting a stage enters full screen. Leaving it (Esc, or a browser that leaves full screen on a tab switch) is logged with its duration, and the student sees a warning with a Return to full screen button. Browsers without the full-screen API (for example iPhone Safari) skip this.
- **Reloads and reconnections.**

During every stage the header shows running totals for Stages 2, 3 and 4 together: tab switches, window blur (another window or app focused while the tab stayed visible), full-screen exits and camera interruptions.

Each event has a client-generated ID, so retries and refreshes never double count. Unsent events wait in `localStorage` and are retried. Counts come from the server, so they survive refreshes. The camera switches off when the stage is submitted or its timer ends.

Monitoring never changes scores, classification or report generation, and never eliminates a student. Administrators see **Proctoring Details** on each student's profile (Dashboard → status list → Open report / Open profile). It shows tab switches, window blur, full-screen exits, time outside the window and camera interruptions per stage and in total, notice acceptance, and a timestamped activity history.

Data is stored in `proctoringConsents`, `proctoringEvents` and `proctoringAudit` and is served only through the administrator API. Settings:

| Variable | Default | Meaning |
|---|---|---|
| `PROCTORING_ENABLED` | `true` | `false` hides the camera notice and logging |
| `PROCTORING_LOG_RETENTION_DAYS` | `180` | Activity logs older than this are deleted hourly |

Administrators can permanently delete a student's activity logs from the profile. They type DELETE to confirm, and an audit entry is kept. Activity documents are a few hundred bytes each, so storage and Render load are negligible.

