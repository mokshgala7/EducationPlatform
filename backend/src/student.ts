import mongoose from "mongoose";
const degree = {
  completed: { type: Boolean, required: true },
  cgpa: Number,
  gradingScale: Number,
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
const schema = new mongoose.Schema(
  {
    fullName: { type: String, required: true },
    rollNumber: { type: String, required: true },
    college: { type: String, required: true },
    rollKey: { type: String, required: true },
    ownerHash: { type: String, required: true, unique: true },
    requestHash: String,
    academicQualifications: {
      class10Percentage: Number,
      class11Percentage: Number,
      class12Percentage: Number,
      undergraduate: degree,
      mba: degree,
    },
    screening: { stage1, stage2: {attemptId:String,status:String,marks:Number,qualification:String,canProceedToStage3:Boolean}, stage3:{attemptId:String,status:String,submittedAt:Date,evaluationStatus:String,marks:Number} },
    currentStage: Number,
  },
  { timestamps: true, bufferCommands: false },
);
schema.index({ college: 1, rollKey: 1 }, { unique: true });
export const Student = mongoose.model("Student", schema);
