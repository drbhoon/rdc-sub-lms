import { describe, expect, it } from "vitest";
import {
  canSupervise, drawSupervisors, isManagerDesignation, locationKey, openUntil, sittingState, type SittingFacts,
} from "./kaushal-supervision";

const person = (id: string, designation: string, locationPlant: string | null) => ({ id, designation, locationPlant });
const learner = { id: "L", locationPlant: "HYD-Nacharam" };
const at = (iso: string) => new Date(iso);

describe("who counts as a manager", () => {
  it("takes managers and heads at every level", () => {
    for (const designation of ["Plant Manager", "Assistant Manager - Sales", "Assistant Manager- HR", "Deputy General Manager - Sales", "Business Manager", "Regional Business Head"]) {
      expect(isManagerDesignation(designation), designation).toBe(true);
    }
  });

  it("does not take incharges, trainees or management trainees", () => {
    for (const designation of ["Assistant Plant Incharge", "Batching Operator", "Management Trainee", "FT", "", null]) {
      expect(isManagerDesignation(designation), String(designation)).toBe(false);
    }
  });
});

describe("drawing supervisors from a different location", () => {
  const people = [
    person("same", "Plant Manager", "HYD - Nacharam"),
    person("noplace", "Plant Manager", null),
    person("junior", "Operator", "MUM-Area Office"),
    person("L", "Plant Manager", "Head Office"),
    person("a", "Plant Manager", "MUM-Area Office"),
    person("b", "Manager - Sales", "NCR-Faridabad"),
    person("c", "Business Head", "Head Office"),
    person("d", "Manager - Accounts", "HYD-Bachupally"),
  ];

  it("offers only managers elsewhere, never the learner, however the location is typed", () => {
    expect(locationKey("HYD - Nacharam")).toBe(locationKey("HYD-Nacharam"));
    expect(people.filter((p) => canSupervise(p, [learner])).map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("gives three, all different", () => {
    const drawn = drawSupervisors(people, [learner]);
    expect(drawn).toHaveLength(3);
    expect(new Set(drawn.map((p) => p.id)).size).toBe(3);
  });

  it("is random: over many draws everyone eligible is offered", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) drawSupervisors(people, [learner]).forEach((p) => seen.add(p.id));
    expect([...seen].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("excludes every selected learner's location", () => {
    const two = [learner, { id: "M", locationPlant: "MUM-Area Office" }];
    expect(drawSupervisors(people, two).map((p) => p.id).sort()).toEqual(["b", "c", "d"]);
  });

  it("offers fewer when fewer qualify", () => {
    expect(drawSupervisors(people.slice(0, 5), [learner]).map((p) => p.id)).toEqual(["a"]);
  });
});

describe("where a sitting stands", () => {
  const base: SittingFacts = { opensAt: at("2026-12-20T04:00:00Z"), closesAt: at("2026-12-20T08:00:00Z"), releasedAt: null, cancelledAt: null, finished: false };

  it("is locked until the supervisor releases it, even inside the window", () => {
    expect(sittingState(base, at("2026-12-20T03:59:00Z"))).toBe("upcoming");
    expect(sittingState(base, at("2026-12-20T05:00:00Z"))).toBe("waiting");
    expect(sittingState(base, at("2026-12-20T08:01:00Z"))).toBe("expired");
  });

  it("is open once released", () => {
    expect(sittingState({ ...base, releasedAt: at("2026-12-20T05:00:00Z") }, at("2026-12-20T05:01:00Z"))).toBe("released");
  });

  it("lets someone released near the end carry on for 90 minutes, not for ever", () => {
    const late = { ...base, releasedAt: at("2026-12-20T07:50:00Z") };
    expect(openUntil(late)).toEqual(at("2026-12-20T09:20:00Z"));
    expect(sittingState(late, at("2026-12-20T09:00:00Z"))).toBe("released");
    expect(sittingState(late, at("2026-12-20T09:21:00Z"))).toBe("expired");
  });

  it("is over once handed in or cancelled", () => {
    const released = { ...base, releasedAt: at("2026-12-20T05:00:00Z") };
    expect(sittingState({ ...released, finished: true }, at("2026-12-20T05:30:00Z"))).toBe("done");
    expect(sittingState({ ...released, cancelledAt: at("2026-12-20T05:10:00Z") }, at("2026-12-20T05:30:00Z"))).toBe("cancelled");
  });
});
