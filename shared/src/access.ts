import type { SetId } from "./assessment";

/** Administrator view of a Stage 2 or Stage 3 access code. */
export interface AccessCodeView {
  code: string;
  stage: 2 | 3;
  setId: SetId;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  status: "active" | "expired" | "revoked";
  uses: number;
  attempts: { studentId: string; fullName: string; rollNumber: string; attemptId: string; startedAt: number }[];
}
/** Returned to a student who enters a valid code, before the attempt starts. The question set is never included. */
export interface CodeCheck {
  stage: 2 | 3;
  expiresAt: number;
}

/** Administrator view of one student's registration and assessment progress. */
export interface AdminStudentRecord {
  studentId: string;
  fullName: string;
  rollNumber: string;
  registeredAt: number | null;
  registration: {
    dateOfBirth: string; age: number | null; gender: string; email: string; mobile: string; city: string; state: string;
    institution: string; degree: string; specialisation: string; graduationYear: number | null; currentStatus: string;
  } | null;
  academic: { class10: number | null; class12: number | null };
  stage2: { attemptId: string; setId: string; accessCode: string | null; startedAt: number; submittedAt: number | null;
    status: string; answered: number; unanswered: number; testing: boolean } | null;
  stage3: { attemptId: string; setId: string; accessCode: string | null; startedAt: number; submittedAt: number | null;
    answered: number; unanswered: number; evaluation: "evaluated" | "pending" | "not_submitted";
    evaluator: string | null; evaluatedAt: number | null; testing: boolean } | null;
  stage4: { attemptId: string; startedAt: number; submittedAt: number | null; answered: number; unanswered: number; bankVersion: string } | null;
}
