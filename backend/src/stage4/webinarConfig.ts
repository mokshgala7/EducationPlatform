import { stage4Sections } from "@bfsi/validation";

export const webinarCriteria = {
  requiredAnswers: stage4Sections.reduce((sum, section) => sum + section.questions, 0),
  overallMinimum: 27,
  competencyMinimums: {
    "Ethics & Integrity": 5,
    "Compliance & Risk": 5,
  },
};
