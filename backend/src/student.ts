import mongoose from "mongoose";
const degree = {
  completed: { type: Boolean, required: true },
  cgpa: Number,
  gradingScale: Number,
  equivalentPercentage: Number,
  conversionUniversity: String,
};
const stage1 = {
  status: String,
  screeningMode: String,
  academicEligibility: String,
  eligibilityReasons: [String],
  ruleVersion: String,
  submittedAt: Date,
  canProceedToStage2: Boolean,
};
/** Registration details collected from December 2026. Older records do not have them. */
const registration = {
  dateOfBirth: String,
  age: Number,
  gender: String,
  email: String,
  emailKey: String,
  mobile: String,
  mobileKey: String,
  city: String,
  state: String,
  institution: String,
  degree: String,
  degreeOther: String,
  specialisation: String,
  graduationYear: Number,
  currentStatus: String,
};
const schema = new mongoose.Schema(
  {
    fullName: { type: String, required: true },
    rollNumber: { type: String, required: true },
    college: { type: String, required: true },
    rollKey: { type: String, required: true },
    ownerHash: { type: String, required: true, unique: true },
    requestHash: String,
    prototypeSession: Boolean,
    registration,
    academicQualifications: {
      class10Percentage: Number,
      class11Percentage: Number, // Retained for historical records.
      class12Percentage: Number,
      undergraduate: degree,
      mba: degree,
    },
    screening: { stage1, stage4: { attemptId: String, submittedAt: Date, bankVersion: String, webinarEligibility: mongoose.Schema.Types.Mixed }, stage2: {attemptId:String,status:String,marks:Number,qualification:String,canProceedToStage3:Boolean}, stage3:{attemptId:String,status:String,submittedAt:Date,evaluationStatus:String,marks:Number} },
    currentStage: Number,
  },
  { timestamps: true, bufferCommands: false },
);
schema.index({ college: 1, rollKey: 1 }, { unique: true });
// Duplicate registrations are refused by email and by mobile number. Records without these fields are unaffected.
schema.index({ "registration.emailKey": 1 }, { unique: true, partialFilterExpression: { "registration.emailKey": { $type: "string" } } });
schema.index({ "registration.mobileKey": 1 }, { unique: true, partialFilterExpression: { "registration.mobileKey": { $type: "string" } } });
export const Student = mongoose.model("Student", schema);
