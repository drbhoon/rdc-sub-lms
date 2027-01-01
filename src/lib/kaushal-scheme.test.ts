import { describe, expect, it } from "vitest";
import { masterJoiningDate } from "./master";
import { colourForPercent, firstFunction, functionOrder, kaushalScore, parseColour, placePerson, targetFor, traineeBatchSizes, withOverride, type SchemePerson } from "./kaushal-scheme";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const now = d("2027-01-01");
const companies = ["RDC Concrete India Ltd."];
const person = (over: Partial<SchemePerson>): SchemePerson => ({
  id: Math.random().toString(36), designation: "Plant Manager", masterRole: "PM", plantCode: "P101", rollType: "onroll",
  companyName: "RDC Concrete India Ltd.", dateOfJoining: d("2020-01-01"), ...over,
});
const place = (p: SchemePerson, people: SchemePerson[] = [p]) => placePerson(p, { companies, batchSizes: traineeBatchSizes(people), now });

describe("colours and scores", () => {
  it("Green from 23 of 30 (76.7%), Yellow from 63", () => {
    expect(colourForPercent((23 / 30) * 100)).toBe("GREEN");
    expect(colourForPercent(0.4 * 80 + 0.6 * (23 / 30) * 100 - 0.5)).toBe("GREEN");
    expect(colourForPercent((22.9 / 30) * 100)).toBe("YELLOW");
    expect(colourForPercent(63)).toBe("YELLOW");
    expect(colourForPercent(62.9)).toBe("RED");
  });
  it("score is the average of 5/3/1", () => {
    expect(kaushalScore({ batching: "GREEN", materials: "YELLOW", technical: "RED" })).toBe(3);
    expect(kaushalScore({ batching: "GREEN", materials: "GREEN", technical: "YELLOW" })).toBe(4.3);
  });
  it("reads the status file", () => {
    expect(parseColour(" green ")).toBe("GREEN");
    expect(parseColour("Y")).toBe("YELLOW");
    expect(parseColour("")).toBeNull();
    expect(parseColour("blue")).toBeNull();
  });
});

describe("who is in", () => {
  it("on-roll PM at a plant is staff", () => expect(place(person({}))).toMatchObject({ inScheme: true, category: "STAFF" }));
  it("no plant code = office, left out but flagged", () => expect(place(person({ plantCode: null }))).toMatchObject({ inScheme: false, nearMiss: true }));
  it("sales staff are out", () => expect(place(person({ masterRole: "Sales", designation: "Sales Executive" })).inScheme).toBe(false));
  it("other companies are out", () => expect(place(person({ companyName: "Robo Silicon Pvt. Ltd." })).inScheme).toBe(false));
  it("role from designation when master Role is empty", () => expect(place(person({ masterRole: null, designation: "Assistant Manager - Technical" })).inScheme).toBe(true));
  it("TP Batching Plant Operator is in", () => expect(place(person({ rollType: "offroll", masterRole: "BPO", designation: "Batching Plant Operator", plantCode: null, companyName: "Third Party" }))).toMatchObject({ inScheme: true, category: "STAFF_TP" }));
  it("TP at a Robo/Ultrafine site is out but flagged", () => expect(place(person({ rollType: "offroll", masterRole: "BPO", designation: "Batching Plant Operator", plantCode: null, companyName: "Third Party", location: "ROBO-Girmapur Plant" }))).toMatchObject({ inScheme: false, nearMiss: true }));
  it("Accounts are always out, even when added", () => {
    const placed = place(person({ masterRole: "AAM", designation: "Area Accounts Manager" }));
    expect(placed).toMatchObject({ inScheme: false, barred: true });
    expect(withOverride(placed, { included: true, reason: "asked" }).inScheme).toBe(false);
    expect(place(person({ rollType: "offroll", masterRole: "Accounts", designation: "Trainee Accounts", plantCode: null, companyName: "Third Party" })).barred).toBe(true);
  });
  it("Head Office is always out", () => expect(place(person({ masterRole: "Technical", designation: "Manager - Technical", location: "Head office" }))).toMatchObject({ inScheme: false, barred: true }));
  it("other TP staff are out", () => expect(place(person({ rollType: "offroll", masterRole: "Driver", designation: "Driver", plantCode: null, companyName: "Third Party" })).inScheme).toBe(false));
  it("new joiners wait 30 days", () => {
    const placed = place(person({ dateOfJoining: d("2026-12-20") }));
    expect(placed.inScheme).toBe(false);
    expect(placed.joinsOn?.toISOString().slice(0, 10)).toBe("2027-01-19");
  });
  it("Super Admin add and remove", () => {
    const out = person({ masterRole: "Sales" });
    expect(withOverride(place(out), { included: true, reason: "asked by BH" })).toMatchObject({ inScheme: true, category: "ADDED" });
    const staff = person({});
    expect(placePerson(staff, { companies, batchSizes: new Map(), now, override: { included: false, reason: "long leave" } }).inScheme).toBe(false);
  });
});

describe("Cubs and Colts", () => {
  const trainee = (doj: string, over: Partial<SchemePerson> = {}) => person({ designation: "Trainee Engineer", masterRole: "Operations", plantCode: null, dateOfJoining: d(doj), ...over });
  const batch = [trainee("2026-08-24"), trainee("2026-08-24"), trainee("2026-08-24")];
  const pair = [trainee("2026-06-16"), trainee("2026-06-16")];
  const all = [...batch, ...pair];
  it("3 or more on the same day are Cubs", () => expect(place(batch[0], all).category).toBe("CUB"));
  it("2 or fewer on the same day are Colts", () => expect(place(pair[0], all).category).toBe("COLT"));
  it("any TP trainee is a Colt", () => expect(place(trainee("2026-08-24", { rollType: "offroll", companyName: "Third Party" }), all).category).toBe("COLT_TP"));
  it("Sales trainees take Technical only", () => {
    const sales = trainee("2026-08-24", { designation: "Trainee - Sales", masterRole: "Sales" });
    const placed = place(sales, [...batch, sales]);
    expect(placed).toMatchObject({ inScheme: true, category: "CUB", salesTrainee: true, required: ["technical"] });
  });
  it("Accounts trainee is out", () => expect(place(trainee("2026-08-24", { designation: "Trainee - Accounts", masterRole: "Finance" }), all).inScheme).toBe(false));
});

describe("targets and first course", () => {
  const G = "GREEN" as const, Y = "YELLOW" as const, R = "RED" as const;
  it("Cub needs all three Green", () => {
    expect(targetFor({ category: "CUB", salesTrainee: false }, { batching: G, materials: G, technical: Y }, d("2026-08-24")).met).toBe(false);
    expect(targetFor({ category: "CUB", salesTrainee: false }, { batching: G, materials: G, technical: G }, d("2026-08-24")).met).toBe(true);
  });
  it("staff: Green in all three; Colts (absorption): 3.5 and two Greens", () => {
    expect(targetFor({ category: "STAFF", salesTrainee: false }, { batching: G, materials: G, technical: R }, null).met).toBe(false);
    expect(targetFor({ category: "STAFF_TP", salesTrainee: false }, { batching: G, materials: G, technical: G }, null).met).toBe(true);
    expect(targetFor({ category: "COLT", salesTrainee: false }, { batching: G, materials: Y, technical: Y }, null).met).toBe(false);
    expect(targetFor({ category: "COLT", salesTrainee: false }, { batching: G, materials: G, technical: R }, null).met).toBe(true);
  });
  it("course order: Technical staff B, T, M; everyone else B, M, T; Sales T only", () => {
    const all = ["batching", "materials", "technical"] as const;
    expect(functionOrder("technical", [...all])).toEqual(["batching", "technical", "materials"]);
    expect(functionOrder(null, [...all])).toEqual(["batching", "materials", "technical"]);
    expect(functionOrder("materials", [...all])).toEqual(["batching", "materials", "technical"]);
    expect(functionOrder("technical", ["technical"])).toEqual(["technical"]);
  });
  it("next course: the first in their order that is not Green", () => {
    expect(firstFunction({ batching: Y, materials: R, technical: G }, ["batching", "materials", "technical"])).toBe("batching");
    expect(firstFunction({ batching: G, materials: R, technical: Y }, ["batching", "technical", "materials"])).toBe("technical");
    expect(firstFunction({ batching: G, materials: G, technical: G }, ["batching", "materials", "technical"])).toBeNull();
  });
});

describe("date of joining from the master", () => {
  it("reads the formats the master uses", () => {
    expect(masterJoiningDate({ date_of_joining: "24-Aug-26" })?.toISOString().slice(0, 10)).toBe("2026-08-24");
    expect(masterJoiningDate({ date_of_joining: "16-10-2024" })?.toISOString().slice(0, 10)).toBe("2024-10-16");
    expect(masterJoiningDate({ doj: "2024-10-16" })?.toISOString().slice(0, 10)).toBe("2024-10-16");
    expect(masterJoiningDate({ doj: "2024-10-15T18:30:00.000Z" })?.toISOString().slice(0, 10)).toBe("2024-10-16");
    expect(masterJoiningDate({ date_of_joining: "rubbish" })).toBeNull();
  });
});
