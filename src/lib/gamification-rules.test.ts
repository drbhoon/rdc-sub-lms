import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, EMPTY_COUNTS, badgeByKey, badgeProgress, levelFor, normaliseConfig, podiumPlaces, pointLines, rankRows, standingFor } from "./gamification-rules";

const counts = (over: Partial<typeof EMPTY_COUNTS>) => ({ ...EMPTY_COUNTS, ...over });

describe("gamification rules", () => {
  it("gives the old Deeksha points: lesson 25, course 150, certificate 150, test 1", () => {
    const standing = standingFor(counts({ lessons: 10, courses: 2, certificates: 1, testsPassed: 3, surveys: 4, activeDays: 9 }), DEFAULT_CONFIG);
    expect(standing.points).toBe(250 + 300 + 150 + 3);
  });

  it("counts extra actions only when switched on", () => {
    const config = normaliseConfig({ points: { survey: { on: true, points: 10 } } });
    const lines = pointLines(counts({ surveys: 4 }), config);
    expect(lines.find((line) => line.key === "survey")?.points).toBe(40);
    expect(lines.find((line) => line.key === "activeDay")).toBeUndefined();
  });

  it("earns badges at 1, 2, 4 ... and sign-in badges from 4 days", () => {
    const families = badgeProgress(counts({ courses: 5, activeDays: 3 }), DEFAULT_CONFIG);
    const learning = families.find((family) => family.family.key === "learning")!;
    expect(learning.earned.map((badge) => badge.name)).toEqual(["Learning Newbie", "Learning Grower", "Learning Adventurer"]);
    expect(learning.next?.needs).toBe(8);
    expect(families.find((family) => family.family.key === "activity")!.earned).toHaveLength(0);
  });

  it("raises the level by whichever rule is furthest", () => {
    expect(levelFor(0, 0, 0, DEFAULT_CONFIG).level).toBe(1);
    expect(levelFor(6500, 1, 2, DEFAULT_CONFIG).level).toBe(3);
    expect(levelFor(100, 11, 2, DEFAULT_CONFIG).level).toBe(3);
    const pointsOnly = normaliseConfig({ levels: { courses: { on: false }, badges: { on: false } } });
    expect(levelFor(100, 11, 20, pointsOnly).level).toBe(1);
  });

  it("never lets a level rule be every 0", () => {
    expect(normaliseConfig({ levels: { points: { on: true, every: 0 } } }).levels.points.every).toBe(1);
  });

  it("shares a place on a tie and the next score is the next place", () => {
    const rows = rankRows([{ name: "B", v: 5 }, { name: "A", v: 5 }, { name: "C", v: 2 }], (row) => row.v);
    expect(rows.map((row) => [row.name, row.rank])).toEqual([["A", 1], ["B", 1], ["C", 2]]);
  });

  it("gives the podium one block per place, never the same place twice", () => {
    const ranked = rankRows([
      { name: "Puja", v: 2831 },
      ...Array.from({ length: 40 }, (_, i) => ({ name: `Tied ${String(i).padStart(2, "0")}`, v: 1210 })),
      { name: "Ravi", v: 900 }, { name: "Sita", v: 900 }, { name: "Later", v: 50 },
    ], (row) => row.v);
    const places = podiumPlaces(ranked);
    expect(places.map((place) => [place.rank, place.first.name, place.value, place.others])).toEqual([
      [1, "Puja", 2831, 0], [2, "Tied 00", 1210, 39], [3, "Ravi", 900, 1],
    ]);
    expect(podiumPlaces(rankRows([{ name: "Only", v: 3 }], (row) => row.v))).toHaveLength(1);
    expect(podiumPlaces([])).toEqual([]);
  });

  it("names a badge from its key", () => {
    expect(badgeByKey("certificate-8")?.name).toBe("Certification Grandmaster");
    expect(badgeByKey("nonsense-1")).toBeNull();
  });
});
