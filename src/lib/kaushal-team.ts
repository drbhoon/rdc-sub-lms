/**
 * Who sees which plants on the Kaushal "my plants" page (Dr Bhoon, 2027-01-01): the Plant Manager of the plant, the
 * PM's RM (reporting manager) and the Business Head (the RM's RM). All three sign in as learners. The reporting
 * line comes from the employee master. Pure, so it is tested without a database.
 */

/** The people in charge of a plant: the master's Role "PM", and "Plant Head" at the plants that have one. */
export const PLANT_IN_CHARGE_ROLES = ["PM", "Plant Head"];

export type TeamPerson = { code: string; role: string | null; plantCode: string | null; managerCode: string | null };
export type PlantAccess = "PM" | "RM" | "Business Head";
/** Plant code → how this person reaches it (the closest link wins: PM before RM before Business Head). */
export type PlantScope = Map<string, { how: PlantAccess; via: string[] }>;

const norm = (code: string | null | undefined) => String(code ?? "").trim().toUpperCase();
export const isPlantInCharge = (person: Pick<TeamPerson, "role" | "plantCode">) =>
  Boolean(norm(person.plantCode)) && PLANT_IN_CHARGE_ROLES.some((role) => role.toLowerCase() === String(person.role ?? "").trim().toLowerCase());

/**
 * The plants `viewer` may see. `people` needs the viewer's direct reports and theirs (anyone else is ignored).
 * A manager code equal to the person's own code (the top of the master) is not a reporting line.
 */
export function plantsInCharge(viewer: string, people: TeamPerson[]): PlantScope {
  const me = norm(viewer);
  const scope: PlantScope = new Map();
  if (!me) return scope;
  const managerOf = (person: TeamPerson) => (norm(person.managerCode) === norm(person.code) ? "" : norm(person.managerCode));
  const direct = new Set(people.filter((person) => managerOf(person) === me).map((person) => norm(person.code)));
  const rank: Record<PlantAccess, number> = { PM: 0, RM: 1, "Business Head": 2 };
  const give = (plant: string, how: PlantAccess, pm: string) => {
    const seen = scope.get(plant);
    if (!seen || rank[how] < rank[seen.how]) scope.set(plant, { how, via: how === "PM" ? [] : [pm] });
    else if (seen.how === how && how !== "PM" && !seen.via.includes(pm)) seen.via.push(pm);
  };
  for (const person of people) {
    if (!isPlantInCharge(person)) continue;
    const plant = norm(person.plantCode);
    const code = norm(person.code);
    const manager = managerOf(person);
    if (code === me) give(plant, "PM", code);
    else if (manager === me) give(plant, "RM", code);
    else if (manager && direct.has(manager)) give(plant, "Business Head", code);
  }
  return scope;
}
