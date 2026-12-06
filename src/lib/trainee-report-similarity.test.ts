import { describe, expect, test } from "vitest";
import { boilerplate, findOverlaps, shingles, words } from "./trainee-report-similarity";

// Template headings every trainee types under. Long enough to form shingles.
const TEMPLATE = `Monthly progress report for graduate engineer trainees at RDC Concrete India Limited.
Section one contributions to SARTAJ improvement during the month under review.
Section two engagement and knowledge sharing with plant team members.`;

const BODY_A = `This month I worked on reducing the batching cycle time at the Whitefield plant.
I studied the aggregate moisture probe readings every morning and corrected the water
dosage on the panel which brought the slump variation down from forty to fifteen millimetres.
I also helped the QC engineer cast cubes for the M40 pour at the metro site and recorded
the seven day strengths in the register.`;

const BODY_B = `I spent most of the month with the transit mixer fleet, tracking turnaround time
for each truck and finding that the wash bay queue added twenty minutes per trip.
After discussing with the logistics in charge we staggered the dispatch so that two trucks
never arrive at the wash bay together, and the average cycle dropped by twelve minutes.`;

const BODY_C = `My focus was the admixture stock audit. The physical count of the superplasticiser
tank did not match the ERP balance, and I traced the gap to two challans posted twice.
I raised it with the plant accountant and the entries were reversed before month end.`;

const BODY_D = `In the second half of the month I shadowed the plant in charge during customer
complaints. One builder reported low early strength on a slab; we pulled the batch tickets,
checked the cement lot and the retarder dose, and found the site had added water after
discharge. I drafted the reply letter with the cube results attached and the customer
accepted it. I also prepared the weekly preventive maintenance checklist for the twin shaft
mixer and the screw conveyors, and trained two new helpers on lockout before cleaning.`;

test('words strips punctuation and case', () => {
  expect(words('Hello, World!  M-40 cubes.')).toEqual(['hello', 'world', 'm', '40', 'cubes']);
});

test('shared template text alone raises no flag once enough trainees use it', () => {
  const docs = [
    { id: "1", owner: 'A', text: `${TEMPLATE}\n${BODY_A}` },
    { id: "2", owner: 'B', text: `${TEMPLATE}\n${BODY_B}` },
    { id: "3", owner: 'C', text: `${TEMPLATE}\n${BODY_C}` },
  ];
  expect(findOverlaps(docs, docs)).toEqual([]);
});

test('a copied report is flagged as COPY on both sides, HIGH when mostly copied', () => {
  const docs = [
    { id: "1", owner: 'A', text: `${TEMPLATE}\n${BODY_A}` },
    { id: "2", owner: 'B', text: `${TEMPLATE}\n${BODY_A}\nI also attended the safety meeting.` },
    { id: "3", owner: 'C', text: `${TEMPLATE}\n${BODY_C}` },
  ];
  const flags = findOverlaps(docs, docs);
  const pairs = flags.map((f) => `${f.subjectId}->${f.otherId}:${f.kind}:${f.severity}`).sort();
  expect(pairs).toEqual(['1->2:copy:high', '2->1:copy:high']);
  const f = flags.find((x) => x.subjectId === "2")!;
  expect(f.share).toBeGreaterThanOrEqual(80);
  expect(f.passages[0].text).toContain('aggregate moisture probe');
});

test('a partly copied paragraph is flagged MEDIUM', () => {
  const docs = [
    { id: "1", owner: 'A', text: `${TEMPLATE}\n${BODY_A}\n${BODY_B}` },
    { id: "2", owner: 'B', text: `${TEMPLATE}\n${BODY_C}\n${BODY_D}\n${BODY_B}` },
    { id: "3", owner: 'C', text: `${TEMPLATE}\nSomething entirely different about cube testing and curing tanks at the lab.` },
  ];
  const flags = findOverlaps(docs, docs);
  const two = flags.find((x) => x.subjectId === "2" && x.otherId === "1")!;
  expect(two).toBeTruthy();
  expect(two.kind).toBe('copy');
  expect(two.severity).toBe('medium');
  expect(two.longestRunWords).toBeGreaterThanOrEqual(40);
});

test('reusing your own earlier report is a REPEAT, not a COPY', () => {
  const corpus = [
    { id: "10", owner: 'A', text: `${TEMPLATE}\n${BODY_A}` },   // last month
    { id: "11", owner: 'A', text: `${TEMPLATE}\n${BODY_A}` },   // this month, unchanged
    { id: "12", owner: 'B', text: `${TEMPLATE}\n${BODY_B}` },
    { id: "13", owner: 'C', text: `${TEMPLATE}\n${BODY_C}` },
  ];
  const flags = findOverlaps([corpus[1]], corpus);
  expect(flags).toHaveLength(1);
  expect(flags[0].otherId).toBe("10");
  expect(flags[0].kind).toBe('repeat');
  expect(flags[0].severity).toBe('high');
});

test('two trainees sharing text is never treated as template', () => {
  const a = shingles(words(BODY_A));
  const common = boilerplate([{ owner: 'A', set: a.set }, { owner: 'B', set: a.set }]);
  expect(common.size).toBe(0);
});

test('an empty or unreadable report is skipped, not flagged', () => {
  const docs = [
    { id: "1", owner: 'A', text: '' },
    { id: "2", owner: 'B', text: BODY_B },
  ];
  expect(findOverlaps(docs, docs)).toEqual([]);
});

describe("the rules around the detector", () => {
  test("a flag reads as one line", async () => {
    const { flagLine, flagSummary } = await import("./trainee-report-rules");
    const other = { assignment_id: "x", cycle_id: "c", trainee_code: "A01", trainee_name: "Ravi", period_label: "August 2026", same_cycle: false };
    expect(flagLine({ kind: "copy", share: 62, other })).toBe("62% matches Ravi (A01), August 2026");
    expect(flagLine({ kind: "repeat", share: 80, other })).toBe("80% repeats own August 2026 report");
    expect(flagSummary([{ kind: "copy", severity: "high", share: 62, longest_run_words: 50, verdict: "copied", explanation: "", passages: [], other: { ...other, same_cycle: true } }])).toBe("Copy HIGH: 62% matches Ravi (A01)");
  });
});
