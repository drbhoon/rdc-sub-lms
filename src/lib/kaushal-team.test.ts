import { describe, expect, it } from "vitest";
import { plantsInCharge, type TeamPerson } from "./kaushal-team";

const people: TeamPerson[] = [
  { code: "PM1", role: "PM", plantCode: "P01", managerCode: "RM1" },
  { code: "PM2", role: "PM", plantCode: "P02", managerCode: "RM1" },
  { code: "PM3", role: "pm", plantCode: "p03", managerCode: "RM2" },
  { code: "PH1", role: "Plant Head", plantCode: "P04", managerCode: "BH1" },
  { code: "RM1", role: "BM", plantCode: null, managerCode: "BH1" },
  { code: "RM2", role: "Operations", plantCode: "P09", managerCode: "BH1" },
  { code: "BH1", role: "Business Head", plantCode: null, managerCode: "CEO" },
  { code: "OP1", role: "Operations", plantCode: "P01", managerCode: "PM1" },
  { code: "NOPLANT", role: "PM", plantCode: null, managerCode: "RM1" },
  { code: "TOP", role: "PM", plantCode: "P05", managerCode: "TOP" },
];
const plants = (viewer: string) => Object.fromEntries([...plantsInCharge(viewer, people)].map(([plant, row]) => [plant, row.how]));

describe("Kaushal my-plants scope", () => {
  it("a PM sees their own plant", () => {
    expect(plants("PM1")).toEqual({ P01: "PM" });
    expect(plants("pm3")).toEqual({ P03: "PM" });
  });
  it("the PM's reporting manager sees every plant of the PMs reporting to them", () => {
    expect(plants("RM1")).toEqual({ P01: "RM", P02: "RM" });
    expect(plantsInCharge("RM1", people).get("P01")?.via).toEqual(["PM1"]);
  });
  it("the Business Head (RM of RM) sees the plants two levels down, and a Plant Head reporting straight to them as RM", () => {
    expect(plants("BH1")).toEqual({ P01: "Business Head", P02: "Business Head", P03: "Business Head", P04: "RM" });
  });
  it("nobody else sees a plant: an operator, a PM without a plant code, three levels up", () => {
    expect(plants("OP1")).toEqual({});
    // Three levels above PM1-PM3: not theirs. PH1 reports to BH1, so BH1's manager is two levels above P04.
    expect(plants("CEO")).toEqual({ P04: "Business Head" });
    expect(plants("")).toEqual({});
  });
  it("someone who is their own manager in the master is only the PM of their plant", () => {
    expect(plants("TOP")).toEqual({ P05: "PM" });
  });
});
