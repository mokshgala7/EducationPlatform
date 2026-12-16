/**
 * Personality Development Course: every candidate whose final report recommends the course
 * (Overall personality below 7.00), with an administrator-tracked status.
 */
import mongoose from "mongoose";
import type { CourseStatus, CourseStudent } from "@bfsi/validation";
import { Student } from "../student";
import { reportStates } from "../scoring/report";
import { ExamError } from "../assessment/store";
import { displayId } from "../retries";
import { audit } from "./audit";
import type { AdminActor } from "./auth";

interface Enrolment { _id: string; status: CourseStatus; note?: string; updatedAt: number; updatedBy: string }
const enrolments = () => mongoose.connection.db!.collection<Enrolment>("courseEnrolments");
const emails = () => mongoose.connection.db!.collection<{ _id: string; status: string }>("resultEmails");

export async function courseStudents(): Promise<CourseStudent[]> {
  const students = await Student.find({}, "fullName registration.email").lean();
  const states = await reportStates(students.map(s => String(s._id)));
  const due = students.filter(s => states.get(String(s._id))?.report?.personalityDevelopmentCourse.recommended === true);
  const ids = due.map(s => String(s._id));
  const [records, mails] = await Promise.all([
    enrolments().find({ _id: { $in: ids } }).toArray(),
    emails().find({ _id: { $in: ids } }).toArray(),
  ]);
  const byId = new Map(records.map(r => [r._id, r]));
  const mailed = new Map(mails.map(m => [m._id, m.status]));
  return due.map(s => {
    const id = String(s._id);
    const report = states.get(id)!.report!;
    const record = byId.get(id);
    return {
      studentId: id, displayId: displayId(id), fullName: s.fullName, email: s.registration?.email ?? null,
      overallPersonality: report.overallPersonality.score?.display ?? null,
      focusAreas: report.personalityDevelopmentCourse.focusAreas.map(f => f.replace(/\s*\(.*\)\s*$/, "")),
      reportedAt: report.generatedAt, status: record?.status ?? "not_started", note: record?.note,
      updatedAt: record?.updatedAt, updatedBy: record?.updatedBy, emailed: mailed.get(id) === "sent",
    };
  }).sort((a, b) => b.reportedAt - a.reportedAt);
}

export async function setCourseStatus(studentId: string, status: CourseStatus, note: string | undefined, actor: AdminActor) {
  const listed = (await courseStudents()).some(s => s.studentId === studentId);
  if (!listed) throw new ExamError(409, "This candidate is not required to take the Personality Development Course.");
  await enrolments().updateOne({ _id: studentId },
    { $set: { status, note: note?.trim() || undefined, updatedAt: Date.now(), updatedBy: actor.service ? "service" : `${actor.name} (${actor.email})` } },
    { upsert: true });
  await audit(actor, "course.status", { studentId, details: `Personality Development Course: ${status.replace("_", " ")}${note?.trim() ? " · " + note.trim() : ""}` });
}
export async function deleteCourseRecord(studentId: string, session?: mongoose.mongo.ClientSession) {
  return (await enrolments().deleteOne({ _id: studentId }, { session })).deletedCount;
}
