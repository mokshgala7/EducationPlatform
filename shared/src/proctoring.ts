import { z } from "zod";

/** Assessment stages that are proctored. Stage 1 (registration) is not. */
export const proctoredStages = [2, 3, 4] as const;
export type ProctoredStage = (typeof proctoredStages)[number];
export const proctoredStage = z.union([z.literal(2), z.literal(3), z.literal(4)]);

/**
 * Version of the camera and activity notice that students accept. Bump it when the wording changes.
 * The camera feed is shown only on the student's own screen; it is never recorded, uploaded or stored.
 */
export const proctoringNoticeVersion = "camera-monitoring-notice-2026-12-15";
export const proctoringNotice = [
  "Keep your camera switched on for the whole stage. A live camera preview stays on screen while you work.",
  "Camera interruptions, and leaving this tab or window or minimising the browser, are logged with their time and duration.",
  "These logs are reviewed only by authorised administrators. They do not change your competency scores and do not eliminate you automatically.",
];

export const attemptRef = z.string().min(1).max(120).regex(/^[\w:-]+$/);

export const proctoringEventKinds = ["away", "camera", "reload"] as const;
export type ProctoringEventKind = (typeof proctoringEventKinds)[number];
export const proctoringEvent = z.object({
  id: z.string().uuid(),
  stage: proctoredStage,
  attemptId: attemptRef,
  kind: z.enum(proctoringEventKinds),
  cause: z.string().max(40).regex(/^[a-z_]+$/).optional(),
  startedAt: z.number().int().positive(),
  endedAt: z.number().int().positive().optional(),
}).strict();
export type ProctoringEventInput = z.infer<typeof proctoringEvent>;
export const proctoringEventBatch = z.object({
  sentAt: z.number().int().positive(),
  events: z.array(proctoringEvent).min(1).max(50),
}).strict();

export interface ProctoringPolicy {
  enabled: boolean;
  logRetentionDays: number;
}
export interface ProctoringCounts {
  tabSwitches: number;
  awayMs: number;
  cameraInterruptions: number;
}
export interface ProctoringStatus {
  policy: ProctoringPolicy;
  noticeVersion: string;
  consent: boolean;
  counts: ProctoringCounts;
  serverNow: number;
}

export interface AdminActivity {
  at: number;
  stage: ProctoredStage;
  kind: ProctoringEventKind | "consent";
  cause: string | null;
  durationMs: number | null;
  open: boolean;
}
export interface AdminStageProctoring {
  stage: ProctoredStage;
  attemptIds: string[];
  consentAt: number | null;
  counts: ProctoringCounts;
  cameraOffMs: number;
}
export interface AdminProctoring {
  studentId: string;
  fullName: string;
  rollNumber: string;
  stages: AdminStageProctoring[];
  totals: ProctoringCounts & { cameraOffMs: number };
  activity: AdminActivity[];
  activityTruncated: boolean;
  retention: { logDays: number };
  deletions: { at: number; events: number }[];
}
