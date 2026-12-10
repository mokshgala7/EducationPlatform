# Kunal Sir's Educational Platform

Stage 1 collects student details and records a server-issued screening decision. Use fictional data in this unauthenticated prototype. The supplied college crest is in `frontend/public/assets`. Stage 2 provides a 35-minute assessment and server-scored report. Stage 3 gives students a 20-minute applied financial learning assessment with written case responses. The landing page links to all four stages. Stages open in sequence on submission outside direct prototype mode.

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

The student document stores separate academic qualifications and a versioned Stage 1 result. Stage 2 uses separate collections for versioned questions, attempts, stimuli and cohorts. The student retains a compact attempt and qualification summary.

## Enrollment and developer review

Every valid Stage 1 enrollment opens Stage 2, regardless of school marks or graduation completion. After submitting Stage 2 or Stage 3, candidates can continue to the next stage. Stage 4 displays a submission confirmation.

The Stage 1 form shows academic discount brackets. The fee estimate uses the equally weighted Class 10, Class 12 and undergraduate percentages. Undergraduate percentage is CGPA divided by its maximum grading scale, multiplied by 100. The discount is 40% from 90%, 30% from 80%, 20% from 70%, 10% from 60%, and zero below 60%. The Stage 1 Developer Review lists enrolled students with their marks and payable amounts. Stages 2–4 Developer Review shows protected score summaries. The candidate API omits fees, submitted reports and answer breakdowns.

Configure `STAGE4_REVIEW_KEYS` to provide comma-separated keys shared by all Developer Review pages. The legacy singular setting is also supported. Review in Stages 2–4 also requires the candidate's browser session and any applicable internal Stage 4 access key.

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
5. On the deployed frontend, submit one fresh fictional record and inspect the demo database using Atlas Data Explorer. Verify its institution, original roll number, rule version and decision. Refresh the Stage 2 assessment to check SPA routing.

## Verification

```sh
npm run build
npm test
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' node tests/stage2-browser.cjs
node tests/browser.cjs
```

The database integration test creates and removes a randomly named test database on the supplied server. Use a disposable local MongoDB replica set with permission to create that database. Without the variable, the persistence test is skipped. The browser check needs Google Chrome and a running frontend and API using the default academic rules. Override its default URL with `TEST_FRONTEND_URL`. Each browser run creates one fictional demo submission.

Both production builds and all 29 Node tests passed with the imported bank and an isolated MongoDB replica set. The Stage 2 browser test exercises the complete flow with a fictional student, including the undergraduate gate, both timed exposures, question controls, review, refresh recovery, and automatic scoring. It checks horizontal overflow and panel/footer boundaries at widths of 320, 390, 768, 1024 and 1366 pixels. Its expiry fixture shortens only the deadline of its private test record. For full coverage, supply the private bank and the local test URI. Tests requiring absent inputs are reported as skipped.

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

`SHOW_PROTOTYPE_ANSWERS` defaults to true and is captured at attempt creation. Set it to false before starting a cohort whose active questions should omit answers. The timer is 35 minutes. Students may also submit early from Check Your Work. A 15-second reconciliation sweep and on-access checking finalise expired work. During a Render cold stop, expiration remains authoritative and finalisation resumes at wake-up.

A cohort captures its policy at seed time. Use a fresh `ASSESSMENT_COHORT` when changing campaign or policy. `QUALIFICATION_MODE=threshold` uses an inclusive 1,125-mark minimum. `top_n` uses `TOP_N_LIMIT` (default 200). Run `npm run close:cohort -w backend` with the intended campaign configuration to close admissions. If timers are running, repeat after they expire. Boundary ties stay pending for administrator review. Independent banks of 100 numbers and 100 words are allocated without replacement. Exhaustion blocks new starts; expand the pool with additional unique available records before admitting more students. Explicitly setting `MEMORY_POOL_EXHAUSTION=new_cycle` permits reuse after all active entries of a type have been allocated. The original value and cycle stay on each attempt.

Sessions use an opaque browser key, whose hash is stored server-side. The key persists in this browser profile for assessment recovery. Use fictional data and a separate browser profile per demo student on shared devices.

## Stage 3 content and evaluation

Copy the supplied question JSON to `backend/private/stage3.json`. That path is ignored by Git.

```sh
npm run build
npm run seed:stage3 -w backend
```

The seed validates all nine cases and creates versioned questions, including the rubric and alternative-answer guidance. Each set contains three cases and 1,500 available marks. The supplied JSON was checked against the corresponding PDF for every case stem, theory paragraph, model answer, expected elements and explanation. The PDF and JSON agree on the duration and per-case marks. Stage 3 opens after Stage 2 submission. Set selection is independent of Stage 2. `STAGE3_SET_POLICY=random` enables server assignment for future starts. Existing attempts keep their set and deadline.

The 100-word minimum is advisory. The Stage 3 review page supports early submission. The deadline still submits stored responses automatically. The completion report opens Stage 4 once Stage 3 has been submitted. The evaluation status remains pending, and answered items have null marks until graded. Model answers are only included in active data when `SHOW_PROTOTYPE_ANSWERS` is enabled. The protected report shows the written score and overall evaluator feedback. No combined selection score is assigned.

An authorized operator can load a privately stored external evaluation using `npm run evaluate:stage3 -w backend -- /path/to/evaluation.json`. The file contains `attemptId`, `method`, and `lines`, each with `questionId` and `marks` (five criterion marks in rubric order). Each line may include `feedback`. Top-level `feedback`, `strengths`, and `improvements` are optional. The command validates per-criterion ceilings, evaluates each answered case once, and persists the assessment and student summary atomically. There is no public score-editing endpoint.

New Stage 2 attempts last 35 minutes. Existing deadlines and historical option IDs are preserved. New attempts store stable option IDs independently of displayed letters. The private question bank and URI are excluded from Git.

## Stage 4 bank and developer review

Stage 4 opens after Stage 3 submission. The pending written evaluation does not delay access. Each attempt has one set of 93 questions and four independently timed sections totalling 35 minutes. The API stores assigned order, answers and deadlines, and automatically scores the completed profile.

By default, the backend supplies synthetic questions for demonstrations. For authorised internal use, store the supplied JSON outside source control and set `STAGE4_INTERNAL_BANK_PATH` to its file path and `STAGE4_INTERNAL_ACCESS_KEY` to a strong private key. The internal bank requires this key before any questionnaire content is served. The key is entered on the Stage 4 page. Keep official questionnaire access restricted pending publisher permission for broader use.

Set `STAGE4_REVIEW_KEYS` to one or more comma-separated keys to enable developer review for submitted attempts. The legacy `STAGE4_REVIEW_KEY` setting still accepts a single key. From the Stage 4 submission confirmation, open Developer review and enter any configured key. The candidate view shows a confirmation. Developer review includes the overall situational judgement score, the personality profile and aggregate scores. The review requires the same candidate browser session and any applicable internal access key.

Include `TEST_STAGE4=true` with the Stage 3 browser check to exercise submission and review. Set `TEST_STAGE4_BANK` to the private JSON path when running `npm test` to verify its scoring blueprint.
