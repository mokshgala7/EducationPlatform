# Stage 2 bank validation

The source is the supplied 37-page evaluator copy, revision GPT-TEMP-A001-R003. The imported bank version is `r003-recall-v1`. The database seed checks the blueprint independently of the frontend and refuses to overwrite different content under the same version.

| Competency | Questions in each set | Marks in each set |
| --- | ---: | ---: |
| Reasoning ability | 10 | 300 |
| Business acumen | 7 | 220 |
| Financial acumen | 7 | 220 |
| Overall personality | 6 | 160 |
| Empathy | 5 | 140 |
| Leadership | 6 | 200 |
| Ownership | 5 | 160 |
| Work ethics | 4 | 100 |
| Total | 50 | 1,500 |

Each of Sets A, B and C contains 30 easy, 15 medium and 5 difficult items. All 150 question IDs are distinct. The text accompanying each ordinary textual MCQ key was compared with the keyed option. The imported options use source IDs internally. Their visible letters follow the persisted per-attempt shuffle.

## Agreed adaptations

- Source items 008 and 009 in each set are the two 40-mark reasoning slots used for delayed recall. Item 008 replaces the medium shape equation with word recall. Item 009 retains number recall with a per-attempt assignment. The ordinary scoring distribution is preserved.
- The source cover describes a different exposure/recall schedule. The assignment controls the implemented schedule. Exposure precedes questions 6 and 16, and recall occupies questions 35 and 46.
- Source items 002, 003 and 007 in each set retain their visual tasks. Scalable grids, options and shape equations were redrawn from pages 2–3, 14–15 and 26–27. Their filled cells and equation symbols carry the information. The UI can enlarge the question figure independently of the answer choices.
- The evaluator draft describes behavioural answers as provisional. The prototype uses the source's best keyed responses. Results from attempts with visible answer hints carry an explicit demonstration label. These checks establish extraction, structure and scoring consistency; they do not establish psychometric validity.
