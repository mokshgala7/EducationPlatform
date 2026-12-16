// Unified competency framework validation (Revision 3).
// V-01 to V-64 are the Revision 2 checks rerun against the implemented engine (obsolete expectations updated and
// marked "R3"); V-65 onwards are new Revision 3 checks. Requires the private scoring configuration and banks.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { scoringConfig } = require("../backend/dist/scoring/config");
const E = require("../backend/dist/scoring/engine");
const { Q } = require("../backend/dist/scoring/rational");
const { parseStage4Bank } = require("../backend/dist/stage4/bank");
const { stage4Report } = require("../backend/dist/stage4/scoring");

const bankPath = "backend/private/stage4-bank-r3.json";
const cfg = fs.existsSync("backend/private/scoring/bfsi-scoring-config-r3.json") ? scoringConfig() : null;
const raw = fs.existsSync(bankPath) ? JSON.parse(fs.readFileSync(bankPath, "utf8")) : null;
const skip = !cfg || !raw;
const bank = raw && parseStage4Bank(raw);
const SETS = ["A", "B", "C"];
const CATS = cfg ? Object.keys(cfg.categories.formulas) : [];
const check = (id, name, fn) => test(`${id} ${name}`, { skip }, fn);
const q = v => Q.of(String(v));

// ------------------------------------------------------------------ fixtures
const items = s => Object.entries(cfg.stage2.items).filter(([, it]) => it.set === s);
const keyRole = it => Object.entries(it.options).find(([, o]) => o.role === "KEY")[0];
function keyed(s) {
  return Object.fromEntries(items(s).map(([id, it]) => [id, it.kind === "typed"
    ? { answered: true, correct: true } : { answered: true, optionId: keyRole(it), correct: true }]));
}
function worst(s) {
  return Object.fromEntries(items(s).map(([id, it]) => {
    if (it.kind === "typed") return [id, { answered: true, correct: false }];
    const zero = Object.entries(it.options).find(([, o]) => o.role !== "KEY" && Object.values(o.credit).every(c => q(c).isZero()));
    return [id, zero ? { answered: true, optionId: zero[0], correct: false } : { answered: false, correct: false }];
  }));
}
const casesOf = s => Object.entries(cfg.stage3.cases).filter(([, c]) => c.set === s).map(([id]) => id);
const s3 = (s, level, approach = 0) => E.stage3Scores(cfg, casesOf(s).map(id => ({ questionId: id, approachIndex: approach, levels: Array(5).fill(level) })));
function s4Answers(max = true, extra = {}) {
  const a = {};
  for (const it of cfg.stage4.items.A) a[it.id] = max === it.reverse ? "1" : "5";
  for (const it of cfg.stage4.items.C) {
    const target = max ? 3 : 0;
    a[it.id] = Object.entries(it.ratings).find(([, v]) => v === target)[0];
  }
  for (const it of cfg.stage4.items.D) a[it.id] = max ? "D" : "A";
  Object.assign(a, { Q1: "1", Q2: "1", Q3: "1", Q4: "4", Q5: "1" });
  for (const b of cfg.stage4.items.B.filter(b => b.pairWith))
    a[b.id] = b.relation === "same" ? a[b.pairWith] : String(6 - Number(a[b.pairWith]));
  for (const [k, v] of Object.entries(extra)) if (v === null) delete a[k]; else a[k] = v;
  return a;
}
function rcs(answers) {
  const flat = Object.fromEntries(Object.entries(answers).map(([id, optionId]) => [id, { optionId, activeMs: 2500 }]));
  return stage4Report(bank.sections, flat, [{ startedAt: 0, endedAt: 300000 }, { startedAt: 300000, endedAt: 400000 }], raw.version).confidence.score;
}
function run(s, outcomes, lines, answers) {
  const r2 = E.stage2Scores(cfg, s, outcomes);
  const r3 = lines;
  const r4 = E.stage4Scores(cfg, cfg.stage4.bankVersion, answers);
  const comb = E.combine(cfg, r2, r3, r4);
  const par = Object.fromEntries(comb.parameters.map(p => [p.id, p]));
  const cats = Object.fromEntries(comb.categories.map(c => [c.name, c.score]));
  const conf = rcs(answers);
  return { r2, r3, r4, comb, par, cats, conf, cls: E.classify(cfg, comb, conf) };
}
const fakeCombined = values => ({ categories: CATS.map((name, i) => ({ name, score: q(values[i]), weights: {} })), insufficient: [] });
const cls = values => E.classify(cfg, fakeCombined(values), 100);
const isTen = v => v !== null && v.eq(10);
function prng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ------------------------------------------------------------------ 1. configuration integrity (V-01 to V-16)
let n = 1;
for (const s of SETS) {
  check(`V-${String(n++).padStart(2, "0")}`, `Stage 2 Set ${s}: 50 items; difficulty weights 20/40/60 sum to 1,500 internal units (R3: no reported 1,500 total)`, () => {
    assert.equal(items(s).length, 50);
    assert.equal(items(s).reduce((t, [, it]) => t + it.marks, 0), 1500);
  });
  check(`V-${String(n++).padStart(2, "0")}`, `Stage 2 Set ${s}: Σ parameter maxima (marks × weight) = 1,500, so no evidence is double counted`, () => {
    const total = items(s).reduce((t, [, it]) => t.add(Object.values(it.weights).reduce((u, w) => u.add(q(it.marks).mul(w)), Q.of(0))), Q.of(0));
    assert.ok(total.eq(1500));
  });
}
check("V-07", "Every Stage 2 item: weights sum to 1; exactly one KEY option with credit 1; zero-credit roles earn 0", () => {
  for (const [id, it] of Object.entries(cfg.stage2.items)) {
    assert.ok(Object.values(it.weights).reduce((t, w) => t.add(w), Q.of(0)).eq(1), id);
    if (it.kind !== "mcq") continue;
    const keys = Object.values(it.options).filter(o => o.role === "KEY");
    assert.equal(keys.length, 1, id);
    assert.ok(Object.values(keys[0].credit).every(c => q(c).eq(1)), id);
    for (const o of Object.values(it.options)) if (o.zeroFloor) assert.ok(Object.values(o.credit).every(c => q(c).isZero()), id);
  }
});
check("V-08", "Ethics audit: every unethical (zero-floor) option contributes 0 to every parameter", () => {
  const zf = Object.values(cfg.stage2.items).flatMap(it => Object.values(it.options ?? {}).filter(o => o.zeroFloor));
  assert.ok(zf.length > 0);
  assert.ok(zf.every(o => Object.values(o.credit).every(c => q(c).isZero())));
  assert.ok(zf.every(o => cfg.stage2.zeroCreditRoles.includes(o.role)));
});
check("V-09", "R3: IPIP–HEXACO Section A has 60 items, 10 per trait, 4 facets per trait, 26 reverse-keyed (not the HEXACO-60's 29)", () => {
  const A = cfg.stage4.items.A;
  assert.equal(A.length, 60);
  for (const t of Object.keys(cfg.stage4.traitCodes)) {
    assert.equal(A.filter(i => i.trait === t).length, 10);
    assert.equal(new Set(A.filter(i => i.trait === t).map(i => i.facet)).size, 4);
  }
  assert.equal(A.filter(i => i.reverse).length, 26);
});
check("V-10", "R3: Section C has 15 items rated as permutations of 0–3; 2 each for the five retained competencies and 1 for each new one", () => {
  const C = cfg.stage4.items.C;
  assert.equal(C.length, 15);
  assert.ok(C.every(i => Object.values(i.ratings).sort().join() === "0,1,2,3"));
  const count = c => C.filter(i => i.competency === c).length;
  for (const c of ["Ethics & Integrity", "Compliance & Risk", "Customer Handling", "Accountability", "Decision-making under Pressure"]) assert.equal(count(c), 2);
  for (const c of ["Independent Working", "Initiative", "Adaptability", "Team Orientation", "Collaboration"]) assert.equal(count(c), 1);
});
for (const name of ["Go-Getter", "Strategic Thinker", "Adaptive Learner", "Leader", "Team Builder"])
  check(`V-${String(n++ + 4).padStart(2, "0")}`, `Category ${name} weights total 100`, () =>
    assert.equal(Object.values(cfg.categories.formulas[name]).reduce((t, w) => t + w, 0), 100));
check("V-16", "Stage weights total 100 for all 20 parameters (Revision 3)", () => {
  const w = cfg.stageWeights.revision3;
  assert.equal(Object.keys(w).length, 20);
  assert.ok(Object.values(w).every(x => x.S2 + x.S3 + x.S4 === 100));
});

// ------------------------------------------------------------------ 2. maximum and minimum (V-17 to V-28)
n = 17;
for (const s of SETS) {
  check(`V-${n++}`, `MAX Set ${s}: all 20 parameters = 10`, () => {
    const r = run(s, keyed(s), s3(s, 4), s4Answers(true));
    assert.deepEqual(Object.entries(r.par).filter(([, p]) => !isTen(p.score)).map(([id]) => id), []);
  });
  check(`V-${n++}`, `MAX Set ${s}: categories 10, combined 50, ++, Stage 3 = 10/10 (R3: legacy 1,500 total removed)`, () => {
    const r = run(s, keyed(s), s3(s, 4), s4Answers(true));
    assert.ok(Object.values(r.cats).every(isTen));
    assert.ok(r.comb.combined.eq(50));
    assert.equal(r.cls.indicativeQuadrant, "PLUS_PLUS");
    assert.ok(r.r3.score10.eq(10));
  });
  check(`V-${n++}`, `MIN Set ${s}: every multiple-choice item has a zero-credit option`, () => {
    const w = worst(s);
    assert.deepEqual(items(s).filter(([id, it]) => it.kind === "mcq" && !w[id].optionId).map(([id]) => id), []);
  });
  check(`V-${n++}`, `MIN Set ${s}: all parameters 0, combined 0, −−`, () => {
    const r = run(s, worst(s), s3(s, 0), s4Answers(false));
    assert.deepEqual(Object.entries(r.par).filter(([, p]) => !p.score?.isZero()).map(([id]) => id), []);
    assert.ok(r.comb.combined.isZero());
    assert.equal(r.cls.indicativeQuadrant, "MINUS_MINUS");
  });
}

// ------------------------------------------------------------------ 3. equivalence across sets (V-29 to V-31)
const slotId = (s, slot) => `${s}-${String(slot).padStart(3, "0")}`;
const roles = (s, slot) => new Set(Object.values(cfg.stage2.items[slotId(s, slot)].options ?? {}).map(o => o.role));
check("V-29", "Equivalent responses across sets (2,000 seeded profiles, role-equivalent answers incl. blanks) give identical Stage 2 competency scores", () => {
  const common = {};
  for (let slot = 25; slot <= 50; slot++) common[slot] = [...roles("A", slot)].filter(r => roles("B", slot).has(r) && roles("C", slot).has(r)).sort();
  const rand = prng(7);
  let mismatches = 0;
  for (let trial = 0; trial < 2000; trial++) {
    const pick = {}, correct = {}, blank = {};
    for (let slot = 1; slot <= 50; slot++) {
      if (slot >= 25) pick[slot] = common[slot][Math.floor(rand() * common[slot].length)];
      correct[slot] = rand() < 0.6;
      blank[slot] = rand() < 0.05;
    }
    const scores = SETS.map(s => {
      const o = {};
      for (let slot = 1; slot <= 50; slot++) {
        const id = slotId(s, slot), it = cfg.stage2.items[id];
        if (blank[slot]) { o[id] = { answered: false, correct: false }; continue; }
        if (it.kind === "typed") { o[id] = { answered: true, correct: correct[slot] }; continue; }
        const option = slot < 25
          ? (correct[slot] ? keyRole(it) : Object.entries(it.options).find(([, x]) => x.role !== "KEY")[0])
          : Object.entries(it.options).find(([, x]) => x.role === pick[slot])[0];
        o[id] = { answered: true, optionId: option, correct: false };
      }
      const r = E.stage2Scores(cfg, s, o);
      return JSON.stringify([Object.entries(r.parameters).sort().map(([p, v]) => [p, v?.toString()]), r.overallPersonality?.toString(), r.workingMemory?.toString()]);
    });
    if (!(scores[0] === scores[1] && scores[1] === scores[2])) mismatches++;
  }
  assert.equal(mismatches, 0);
});
check("V-30", "Option-role inventories differ only in the documented slots 028, 034, 039 and 045 (structural; questions unchanged)", () => {
  const differing = [];
  for (let slot = 25; slot <= 50; slot++) {
    const [a, b, c] = SETS.map(s => [...roles(s, slot)].sort().join());
    if (!(a === b && b === c)) differing.push(slot);
  }
  assert.deepEqual(differing, [28, 34, 39, 45]);
});
check("V-31", "Exact random-response expectation per Stage 2 parameter differs across sets by ≤ 0.18 out of 10", () => {
  const params = [...new Set(Object.values(cfg.stage2.items).flatMap(it => Object.keys(it.weights)))];
  for (const p of params) {
    const values = SETS.map(s => {
      let e = Q.of(0), m = Q.of(0);
      for (const [, it] of items(s)) {
        if (!it.weights[p]) continue;
        const max = q(it.marks).mul(it.weights[p]);
        m = m.add(max);
        if (it.kind === "mcq") {
          const opts = Object.values(it.options);
          e = e.add(max.mul(opts.reduce((t, o) => t.add(o.credit[p] ?? 0), Q.of(0))).div(opts.length));
        }
      }
      return e.mul(10).div(m);
    });
    const spread = values.reduce((a, b) => (a.gt(b) ? a : b)).sub(values.reduce((a, b) => (a.lt(b) ? a : b)));
    assert.ok(spread.lte("0.18"), `${p} spread ${spread.truncate(3)}`);
  }
});

// ------------------------------------------------------------------ 4. boundaries, exact arithmetic and display (V-32 to V-40)
check("V-32", "Combined exactly 37.50 with all five categories at 7.50 → +− Keep, with a boundary badge", () => {
  const r = cls([7.5, 7.5, 7.5, 7.5, 7.5]);
  assert.equal(r.status, "PLUS_MINUS");
  assert.ok(r.boundaryReasons.length > 0);
});
check("V-33", "Combined 37.49 → −− Eliminated", () => assert.equal(cls([7.5, 7.49, 7.5, 7.5, 7.5]).status, "MINUS_MINUS"));
check("V-34", "All categories exactly 8.00 → ++ Must Want", () => assert.equal(cls([8, 8, 8, 8, 8]).status, "PLUS_PLUS"));
check("V-35", "Category exactly 7.995 is not ≥ 8.00 → +− Keep; displayed 7.99", () => {
  assert.equal(cls([8.3, 8.3, 7.995, 8.3, 8.3]).status, "PLUS_MINUS");
  assert.equal(q(7.995).truncate(2), "7.99");
});
check("V-36", "Three categories ≥ 7.5 and combined ≥ 37.5 → −+ Conditional Keep", () => assert.equal(cls([9.6, 9, 5, 6, 9]).status, "MINUS_PLUS"));
check("V-37", "Brief examples: 42.0 ++ / 38.5 +− / 38.6 −+ / 34.0 −−", () => {
  assert.deepEqual([[9, 8.5, 8, 8.5, 8], [9, 8, 8, 7.5, 6], [9.6, 9, 5, 6, 9], [7, 6, 7, 6, 8]].map(v => cls(v).status),
    ["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS"]);
});
check("V-38", "Exact arithmetic (Example 13): Go-Getter is exactly 7.50 → +− Keep, whereas binary floating point would give −+", () => {
  const par = { P05: "7.31", P06: "8.44", P07: "9.35", P09: "6.13", P10: "6.84" };
  const w = cfg.categories.formulas["Go-Getter"];
  const exact = Object.entries(w).reduce((t, [p, x]) => t.add(q(par[p]).mul(x)), Q.of(0)).div(100);
  const float = Object.entries(w).reduce((t, [p, x]) => t + Number(par[p]) * x / 100, 0);
  assert.ok(exact.eq("15/2"));
  assert.ok(float < 7.5);
  const others = [9, 8, 8, 7];
  assert.equal(E.quadrant(cfg, [exact, ...others.map(q)]), "PLUS_MINUS");
  assert.equal(E.quadrant(cfg, [q(float), ...others.map(q)]), "MINUS_PLUS");
});
check("V-39", "Truncated 2-decimal display never crosses a threshold the exact value has not (100,000 seeded values)", () => {
  const rand = prng(3);
  let bad = 0;
  for (let i = 0; i < 100000; i++) {
    const v = new Q(BigInt(Math.floor(rand() * 1000001)), 100000n);
    for (const t of ["15/2", "8", "75/2"]) if (v.gte(t) !== Q.of(v.truncate(2)).gte(t)) bad++;
  }
  assert.equal(bad, 0);
});
check("V-40", "Contrast: conventional half-up rounding would contradict the decision in some cases", () => {
  const rand = prng(5);
  let bad = 0;
  for (let i = 0; i < 100000; i++) {
    const v = new Q(BigInt(Math.floor(rand() * 1000001)), 100000n);
    if (v.gte(8) !== (Math.round(v.toNumber() * 100) / 100 >= 8)) bad++;
  }
  assert.ok(bad > 0);
});

// ------------------------------------------------------------------ 5. incomplete and missing evidence (V-41 to V-52)
const blankAt = (s, slots) => { const o = keyed(s); for (const slot of slots) o[slotId(s, slot)] = { answered: false, correct: false }; return o; };
check("V-41", "Blank slots 029 and 030 → P06 Stage 2 component null; P06 falls back to Stage 4 alone (R3: now direct behavioural items)", () => {
  const r = run("B", blankAt("B", [29, 30]), s3("B", 4), s4Answers(true));
  assert.equal(r.r2.parameters.P06, null);
  assert.ok(isTen(r.par.P06.score));
  assert.deepEqual(r.par.P06.missing, ["S2"]);
});
check("V-42", "…and the candidate is still classified from the five category scores (score-only rule)", () => {
  const r = run("B", blankAt("B", [29, 30]), s3("B", 4), s4Answers(true));
  assert.ok(r.cls.indicativeQuadrant);
  assert.equal(r.cls.status, r.cls.indicativeQuadrant);
});
check("V-43", "Blank slot 029 only → P06 Stage 2 answered weight below 60% → component null", () => {
  assert.equal(E.stage2Scores(cfg, "B", blankAt("B", [29])).parameters.P06, null);
});
check("V-44", "Blank cognitive item B-001 scores 0 and stays in the denominator: P01 = 10 × 222/242", () => {
  assert.ok(E.stage2Scores(cfg, "B", blankAt("B", [1])).parameters.P01.eq(new Q(2220n, 242n)));
});
const traitIds = t => cfg.stage4.items.A.filter(i => i.trait === t).map(i => i.id);
check("V-45", "R3: Openness 7/10 answered → trait null → P15 null; still classified from the category scores; P14 unaffected", () => {
  const [a, b, c] = traitIds("O");
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, { [a]: null, [b]: null, [c]: null }));
  assert.equal(r.r4.traits.find(t => t.code === "O").mean, null);
  assert.equal(r.par.P15.score, null);
  assert.ok(isTen(r.par.P14.score));
  assert.equal(r.cls.status, r.cls.indicativeQuadrant);
});
check("V-46", "Openness 8/10 answered → mean of the answered items (5.00)", () => {
  const [a, b] = traitIds("O");
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, { [a]: null, [b]: null }));
  assert.ok(r.r4.traits.find(t => t.code === "O").mean.eq(5));
});
const sjtIds = c => cfg.stage4.items.C.filter(i => i.competency === c).map(i => i.id);
check("V-47", "R3: both Decision-making SJT items blank → group null; P08 has only 40% Stage 2 weight → P08 null", () => {
  const [a, b] = sjtIds("Decision-making under Pressure");
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, { [a]: null, [b]: null }));
  assert.equal(r.r4.components.P08, null);
  assert.equal(r.par.P08.score, null);
});
check("V-48", "R3: one of two Decision-making items answered → mean of answered items (10.00)", () => {
  const [a] = sjtIds("Decision-making under Pressure");
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, { [a]: null }));
  assert.ok(r.r4.components.P08.eq(10));
});
check("V-49", "R3: all three career-ambition items blank → P07 null; Go-Getter computed on 85% of its weight and the candidate is classified", () => {
  const ids = cfg.stage4.items.D.filter(i => i.parameter === "P07").map(i => i.id);
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, Object.fromEntries(ids.map(id => [id, null]))));
  assert.equal(r.par.P07.score, null);
  assert.notEqual(r.cats["Go-Getter"], null);
  assert.equal(r.cls.status, r.cls.indicativeQuadrant);
});
check("V-50", "Stage 3 not yet evaluated → P11 is Stage 2 only (below its 60% Stage 3 share) and P12 null; not classified", () => {
  const r = run("B", keyed("B"), null, s4Answers(true));
  assert.equal(r.par.P12.score, null);
  assert.equal(r.cls.status, "NOT_CLASSIFIED_INSUFFICIENT");
});
check("V-51", "RCS = 100 − 40 (attention) − 24 (idealised) − 10 (identical run) − 10 (extreme) = 16 → confidence is not used: classified ++ from the scores", () => {
  const r = run("B", keyed("B"), s3("B", 4), s4Answers(true, { Q4: "2", Q5: "3", Q1: "5", Q2: "5", Q3: "5" }));
  assert.equal(r.conf, 16);
  assert.equal(r.cls.status, "PLUS_PLUS");
});
check("V-52", "RCS floors at 0 (failed attention, idealised, inconsistent pairs, fast answering)", () => {
  const answers = s4Answers(true, { Q4: "1", Q5: "5", Q1: "5", Q2: "5", Q3: "5" });
  for (const b of cfg.stage4.items.B.filter(b => b.pairWith)) // make every consistency pair maximally inconsistent
    answers[b.id] = b.relation === "same" ? String(6 - Number(answers[b.pairWith])) : answers[b.pairWith];
  const flat = Object.fromEntries(Object.entries(answers).map(([id, optionId]) => [id, { optionId, activeMs: 100 }]));
  assert.equal(stage4Report(bank.sections, flat, [{ startedAt: 0, endedAt: 1000 }, { startedAt: 1000, endedAt: 2000 }]).confidence.score, 0);
});

// ------------------------------------------------------------------ 6. Stage 3 (V-53 to V-57)
check("V-53", "Ceiling scaling: A1 liquid-fund (T2) answer capped at 240 with criterion proportions preserved", () => {
  const r = E.stage3Scores(cfg, [{ questionId: "A1", approachIndex: 1, levels: [4, 4, 4, 4, 4] },
    { questionId: "A2", approachIndex: 0, levels: [4, 4, 4, 4, 4] }, { questionId: "A3", approachIndex: 0, levels: [4, 4, 4, 4, 4] }]);
  assert.ok(r.marks.eq(240 + 500 + 700));
  assert.ok(r.P12.eq(q(240).mul("7/10").add(350).add(490).mul(10).div(1050)));
});
n = 54;
for (const s of SETS)
  check(`V-${n++}`, `Stage 3 Set ${s}: 1,500 case marks; Learning ability (P12) 1,050; Critical thinking (P11) 450`, () => {
    const crit = casesOf(s).flatMap(id => cfg.stage3.cases[id].criteria);
    assert.equal(crit.reduce((t, c) => t + c.maxMarks, 0), 1500);
    assert.equal(crit.filter(c => c.parameter === "P12").reduce((t, c) => t + c.maxMarks, 0), 1050);
  });
check("V-57", "R3: standardised ceilings are in force – every tier is one fraction of case marks across all nine cases", () => {
  const ladder = {};
  for (const [id, c] of Object.entries(cfg.stage3.cases))
    for (const ap of c.approaches) {
      const r = E.stage3Case(cfg, { questionId: id, approachIndex: ap.index, levels: [4, 4, 4, 4, 4] });
      (ladder[ap.tier] ??= new Set()).add(r.ceiling.div(c.marks).toString());
      assert.ok(r.ceiling.eq(String(ap.ceiling)));
    }
  assert.deepEqual(Object.fromEntries(Object.entries(ladder).map(([t, v]) => [t, [...v]])),
    { T1: ["1"], T2: ["4/5"], T3: ["3/5"], T4: ["3/10"], T5: ["0"] });
});

// ------------------------------------------------------------------ 7. Stage 4 keys and rules (V-58 to V-62)
check("V-58", "R3: retained SJT items keep the R009 PDF key exactly; new items are permutations of 0–3", () => {
  const expected = ["3210", "2310", "2031", "1032", "1320", "2013", "0312", "0312", "0321", "2310"];
  const C = cfg.stage4.items.C;
  assert.deepEqual(C.slice(0, 10).map(i => "ABCD".split("").map(k => i.ratings[k]).join("")), expected);
  assert.ok(C.slice(10).every(i => Object.values(i.ratings).sort().join() === "0,1,2,3"));
});
check("V-59", "R3: SJT competency blocks S1–2 Ethics, S3–4 Compliance, S5–6 Customer, S7–8 Accountability, S9–10 Decision, S11–15 new", () => {
  assert.deepEqual(cfg.stage4.items.C.map(i => i.competency), [
    "Ethics & Integrity", "Ethics & Integrity", "Compliance & Risk", "Compliance & Risk", "Customer Handling", "Customer Handling",
    "Accountability", "Accountability", "Decision-making under Pressure", "Decision-making under Pressure",
    "Independent Working", "Initiative", "Adaptability", "Team Orientation", "Collaboration"]);
});
check("V-60", "R3: Section B – Q4 expects 4, Q5 expects 1; Q6–Q8 re-paired with IPIP items (same / opposite / opposite)", () => {
  const B = Object.fromEntries(cfg.stage4.items.B.map(i => [i.id, i]));
  const text = id => raw.section_A.find(a => a.id === id).text;
  assert.equal(B.Q4.expected, 4);
  assert.equal(B.Q5.expected, 1);
  assert.deepEqual([text(B.Q6.pairWith), B.Q6.relation], ["Make plans and stick to them.", "same"]);
  assert.deepEqual([text(B.Q7.pairWith), B.Q7.relation], ["Keep in the background.", "opposite"]);
  assert.deepEqual([text(B.Q8.pairWith), B.Q8.relation], ["Am usually a patient person.", "opposite"]);
});
check("V-61", "R3: Section D – K1–K3 ambition (P07), K4–K5 eagerness (P13), K6–K10 one each for P06, P09, P14, P18, P19; ratings A–D = 1–4", () => {
  assert.deepEqual(cfg.stage4.items.D.map(i => i.parameter), ["P07", "P07", "P07", "P13", "P13", "P06", "P09", "P14", "P18", "P19"]);
  assert.ok(cfg.stage4.items.D.every(i => JSON.stringify(i.ratings) === JSON.stringify({ A: 1, B: 2, C: 3, D: 4 })));
});
check("V-62", "Raw trait means are kept separately on the 1–5 scale (Conscientiousness with two direct items at 1 = 4.20)", () => {
  const direct = cfg.stage4.items.A.filter(i => i.trait === "C" && !i.reverse).slice(0, 2).map(i => i.id);
  const r = E.stage4Scores(cfg, cfg.stage4.bankVersion, s4Answers(true, Object.fromEntries(direct.map(id => [id, "1"]))));
  assert.ok(r.traits.find(t => t.code === "C").mean.eq("21/5"));
  assert.ok(r.traits.find(t => t.code === "E").mean.eq(5));
});
check("V-63", "No boundary badge when crossing a nearby benchmark would not change the quadrant: (8.77, 7.82, 7.94, 8.58, 8.23)", () =>
  assert.deepEqual(cls([8.77, 7.82, 7.94, 8.58, 8.23]).boundaryReasons, []));
check("V-64", "Boundary badge for (8.3, 8.3, 7.99, 8.3, 8.3): Adaptive Learner crossing 8.0 would make it ++", () =>
  assert.ok(cls([8.3, 8.3, 7.99, 8.3, 8.3]).boundaryReasons.some(r => r.startsWith("Adaptive Learner"))));

// ------------------------------------------------------------------ 8. New Revision 3 checks (V-65 onwards)
// Keying copied from the official IPIP–HEXACO key (ipip.ori.org/newHEXACO_PI_key.htm), independent of the bank builder.
const OFFICIAL_PLUS = ["Don't pretend to be more than I am.", "Would never take things that aren't mine.", "Try to follow the rules.",
  "Would not enjoy being a famous celebrity.", "Don't think that I'm better than other people.", "Begin to panic when there is danger.",
  "Worry about things.", "Need reassurance.", "Seek support.", "Feel others' emotions.", "Am deeply moved by others' misfortunes.", "Talk a lot.",
  "Am good at making impromptu speeches.", "Make friends easily.", "Enjoy being part of a group.", "Am usually active and full of energy.",
  "Feel that I have a lot of inner strength.", "Am inclined to forgive others.", "Accept people as they are.", "Adjust easily.",
  "Am good at taking advice.", "Am usually a patient person.", "Like order.", "Work hard.", "Get started quickly on doing a job.",
  "Pay attention to details.", "Make plans and stick to them.", "Avoid mistakes.", "See beauty in things that others might not notice.",
  "Am interested in science.", "Love to read challenging material.", "Love to think up new ways of doing things.", "Am full of ideas.",
  "Know that my ideas sometimes surprise people."];
const OFFICIAL_MINUS = ["Use flattery to get ahead.", "Put on a show to impress people.", "Cheat to get ahead.", "Seek status.",
  "Am likely to show off if I get the chance.", "Face danger confidently.", "Remain calm under pressure.", "Am not easily disturbed by events.",
  "Seldom get emotional.", "Don't like to draw attention to myself.", "Find it difficult to approach others.", "Keep in the background.",
  "Keep others at a distance.", "Hold a grudge.", "Get back at people who insult me.", "Am quick to judge others.", "Can't stand being contradicted.",
  "Get irritated easily.", "Often forget to put things back in their proper place.", "Do just enough work to get by.", "Prefer to just let things happen.",
  "Make rash decisions.", "Seldom notice the emotional aspects of paintings and pictures.", "Will not probe deeply into a subject.",
  "Do not have a good imagination.", "Like to be viewed as proper and conventional."];
check("V-65", "Every Section A statement is an official IPIP–HEXACO item with its original keying direction (34 direct, 26 reverse)", () => {
  assert.equal(OFFICIAL_PLUS.length + OFFICIAL_MINUS.length, 60);
  for (const item of raw.section_A) {
    const official = OFFICIAL_PLUS.includes(item.text) ? false : OFFICIAL_MINUS.includes(item.text) ? true : undefined;
    assert.notEqual(official, undefined, item.text);
    assert.equal(item.reverse, official, item.text);
  }
});
check("V-66", "Bank provenance: IPIP source on every item, no claim of being the HEXACO-60, acknowledgement text as specified", () => {
  assert.ok(raw.section_A.every(i => i.source.startsWith("IPIP-HEXACO")));
  assert.match(raw.metadata.personalitySource, /Not the HEXACO-60/);
  assert.equal(raw.metadata.acknowledgement,
    "Personality assessment adapted from the public-domain IPIP–HEXACO scales, based on the research of Michael C. Ashton, Kibeom Lee and Lewis R. Goldberg (2007).");
  assert.equal(raw.metadata.sourceUrl, "https://ipip.ori.org/");
});
check("V-67", "Facet balance: every facet contributes 2 or 3 statements; each trait has 3–5 reverse-keyed statements; no duplicates", () => {
  for (const t of Object.keys(cfg.stage4.traitCodes)) {
    const group = cfg.stage4.items.A.filter(i => i.trait === t);
    const facets = Object.values(group.reduce((m, i) => ({ ...m, [i.facet]: (m[i.facet] ?? 0) + 1 }), {}));
    assert.ok(facets.every(c => c === 2 || c === 3), t);
    const reverse = group.filter(i => i.reverse).length;
    assert.ok(reverse >= 3 && reverse <= 5, t);
  }
  assert.equal(new Set(raw.section_A.map(i => i.text)).size, 60);
});
check("V-68", "Reverse scoring maps 1–5 to 5–1; trait 0–10 = (mean − 1) × 2.5 (all neutral → 5.00; all keyed-high → 10; keyed-low → 0)", () => {
  const neutral = Object.fromEntries(cfg.stage4.items.A.map(i => [i.id, "3"]));
  const hi = E.stage4Scores(cfg, cfg.stage4.bankVersion, s4Answers(true));
  const lo = E.stage4Scores(cfg, cfg.stage4.bankVersion, s4Answers(false));
  const mid = E.stage4Scores(cfg, cfg.stage4.bankVersion, neutral);
  assert.ok(hi.traits.every(t => t.score10.eq(10) && t.mean.eq(5)));
  assert.ok(lo.traits.every(t => t.score10.isZero() && t.mean.eq(1)));
  assert.ok(mid.traits.every(t => t.score10.eq(5)));
  const rev = cfg.stage4.items.A.find(i => i.reverse);
  const one = E.stage4Scores(cfg, cfg.stage4.bankVersion, { ...neutral, [rev.id]: "1" });
  assert.ok(one.traits.find(t => t.code === rev.trait).mean.eq("32/10"));
});
check("V-69", "Emotionality and Extraversion are descriptive only; H, C and A feed overall personality, A agreeableness, O openness", () => {
  const traitsUsed = Object.values(cfg.stage4.components).flat().filter(c => c.trait).map(c => c.trait);
  assert.ok(!traitsUsed.includes("E") && !traitsUsed.includes("X"));
  assert.deepEqual(cfg.stage4.components.P04.map(c => [c.trait, c.weight]), [["H", "2/5"], ["C", "2/5"], ["A", "1/5"]]);
  assert.deepEqual(cfg.stage4.descriptiveOnlyTraits, ["E", "X"]);
});
check("V-70", "The seven weak parameters now have direct Stage 4 behavioural items (no personality proxy)", () => {
  const count = p => cfg.stage4.components[p].flatMap(c => c.items ?? []).length;
  assert.deepEqual(["P06", "P07", "P09", "P13", "P14", "P18", "P19"].map(count), [2, 3, 2, 2, 2, 2, 2]);
  for (const p of ["P06", "P07", "P09", "P13", "P14", "P18", "P19"]) assert.ok(cfg.stage4.components[p].every(c => !c.trait));
});
check("V-71", "Stage weights changed from Revision 2 only for P09, P13, P18 and P19 (documented)", () => {
  const changed = Object.keys(cfg.stageWeights.revision3).filter(p =>
    JSON.stringify(cfg.stageWeights.revision3[p]) !== JSON.stringify(cfg.stageWeights.revision2[p]));
  assert.deepEqual(changed, ["P09", "P13", "P18", "P19"]);
  assert.ok(changed.every(p => cfg.stageWeights.changes[p]));
});
check("V-72", "All 252 questions are mapped: 150 Stage 2, 9 Stage 3 cases (45 criteria), 93 Stage 4 (B → confidence only)", () => {
  assert.equal(Object.keys(cfg.stage2.items).length, 150);
  assert.equal(Object.keys(cfg.stage3.cases).length, 9);
  assert.ok(Object.values(cfg.stage3.cases).every(c => c.criteria.every(cr => ["P11", "P12"].includes(cr.parameter))));
  const s4 = cfg.stage4.items;
  assert.equal(s4.A.length + s4.B.length + s4.C.length + s4.D.length, 93);
  const used = new Set(Object.values(cfg.stage4.components).flat().flatMap(c => c.items ?? []));
  assert.ok(s4.B.every(b => !used.has(b.id)));
  assert.ok([...s4.C, ...s4.D].every(i => used.has(i.id)));
});
check("V-73", "Display truncates and never rounds: 7.999 → 7.99, 8.009 → 8.00, 37.599 → 37.59, 9.9999 → 9.99", () => {
  assert.deepEqual(["7.999", "8.009", "37.599", "9.9999", "0", "10"].map(v => q(v).truncate(2)), ["7.99", "8.00", "37.59", "9.99", "0.00", "10.00"]);
  assert.equal(new Q(2n, 3n).truncate(2), "0.66");
});
check("V-74", "Rule order: all five ≥ 8 → ++ first; −− before Keep even with four categories ≥ 7.5", () => {
  assert.equal(cls([8, 8, 8, 8, 8]).status, "PLUS_PLUS");
  assert.equal(cls([7.5, 7.5, 7.5, 7.5, 7.49]).status, "MINUS_MINUS");
  assert.equal(cls([10, 10, 7.5, 7.5, 2.5]).status, "PLUS_MINUS");
});
check("V-75", "Stage 3: an unanswered case scores 0; a T5 approach scores 0 whatever levels are chosen", () => {
  assert.ok(E.stage3Case(cfg, { questionId: "A1", approachIndex: null, levels: null }).marks.isZero());
  const t5 = cfg.stage3.cases.A1.approaches.find(a => a.tier === "T5");
  assert.ok(E.stage3Case(cfg, { questionId: "A1", approachIndex: t5.index, levels: [4, 4, 4, 4, 4] }).marks.isZero());
  assert.throws(() => E.stage3Case(cfg, { questionId: "A1", approachIndex: 0, levels: [5, 4, 4, 4, 4] }));
});
check("V-76", "Stage 3: identical levels on the model (T1) approach give identical scores in every set", () => {
  for (const level of [0, 1, 2, 3, 4]) {
    const scores = SETS.map(s => s3(s, level).score10.toString());
    assert.equal(new Set(scores).size, 1, `level ${level}`);
  }
});
check("V-77", "A Stage 4 attempt on a superseded or synthetic bank is not scored → not classified", () => {
  assert.equal(E.stage4Scores(cfg, "synthetic-demo", s4Answers(true)), null);
  const comb = E.combine(cfg, E.stage2Scores(cfg, "A", keyed("A")), s3("A", 4), null);
  // The report passes the unscorable bank as a reason; the candidate is then not classified.
  assert.equal(E.classify(cfg, comb, 100, ["Stage 4 was completed on the synthetic demo questionnaire, which cannot be scored."]).status, "NOT_CLASSIFIED_INSUFFICIENT");
});
check("V-78", "Confidence never changes scores or the quadrant: identical categories and classification at RCS 90 and RCS 16", () => {
  const a = run("A", keyed("A"), s3("A", 3), s4Answers(true));
  const b = run("A", keyed("A"), s3("A", 3), s4Answers(true, { Q4: "2", Q5: "3", Q1: "5", Q2: "5", Q3: "5" }));
  assert.deepEqual([a.conf, b.conf], [90, 16]);
  assert.deepEqual(a.comb.categories.map(c => c.score.toString()), b.comb.categories.map(c => c.score.toString()));
  assert.equal(a.cls.status, b.cls.status);
});
check("V-79", "Exact category boundary 8.00 vs 7.99…: one ten-thousandth below 8 is not Must Want, but displays as 7.99", () => {
  const below = Q.of(8).sub(new Q(1n, 10000n));
  assert.equal(E.quadrant(cfg, [below, q(9), q(9), q(9), q(9)]), "PLUS_MINUS");
  assert.equal(below.truncate(2), "7.99");
});
check("V-80", "Parameter needs ≥ 50% of its stage weight: P13 with Stage 4 (40%) only is null; with Stage 2 (60%) only it is scored", () => {
  const ids = cfg.stage4.items.D.filter(i => i.parameter === "P13").map(i => i.id);
  const noS4 = run("A", keyed("A"), s3("A", 4), s4Answers(true, Object.fromEntries(ids.map(id => [id, null]))));
  assert.ok(isTen(noS4.par.P13.score));
  const outcomes = keyed("A");
  for (const [id, it] of items("A")) if (it.weights.P13) outcomes[id] = { answered: false, correct: false };
  const noS2 = run("A", outcomes, s3("A", 4), s4Answers(true));
  assert.equal(noS2.par.P13.score, null);
});
