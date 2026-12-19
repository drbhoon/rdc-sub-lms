/**
 * Reader for the shared employee master in the portal.
 *
 * LMS kept its own employee list, filled from an Excel upload, which meant HR
 * maintained the same people twice and the two drifted apart between uploads.
 * This lets the list be pulled from the one place that is already refreshed
 * nightly from ZingHR and Truein.
 *
 * The rest of the platform resolves ONE person at a time through
 * lib/identity.ts. This is the bulk read: whole populations, filtered.
 */
const MASTER_API_URL = (process.env.MASTER_API_URL || "").replace(/\/$/, "");
const MASTER_API_KEY = process.env.MASTER_API_KEY || "";

/** Named for the POPULATION, never the vendor — ZingHR and the third-party
 *  system can both be replaced, and the values outlive either. */
export type MasterSource = "onroll" | "offroll";

export interface MasterEmployee {
  employee_code: string;
  employee_name: string;
  designation: string | null;
  location: string | null;
  city: string | null;
  company: string | null;
  official_email_id: string | null;
  contact_number: string | null;
  manager_name: string | null;
  /** ZingHR ReportingManagerCode (Truein Manager ID for off roll). Older portals leave it out. */
  reporting_manager_code?: string | null;
  source: string | null;
  /** Joined in by the portal, so an import needs no second call per person. */
  person_id: string | null;
  /**
   * False for someone who has left. Only present when leavers were asked for
   * (include_inactive); an older portal that ignores that returns active people
   * only and omits this, so "missing" means active.
   */
  is_active?: boolean;
  date_of_leaving?: string | null;
}

export function masterConfigured(): boolean {
  return Boolean(MASTER_API_URL && MASTER_API_KEY);
}

/**
 * Fetch employees, optionally narrowed to on-roll or off-roll.
 *
 * Throws rather than returning a result object: unlike the per-person resolve,
 * there is no sensible way to half-import a list, and the caller is an HR
 * action with a human watching who needs to be told what went wrong.
 */
export async function fetchMasterEmployees(sources: MasterSource[] = [], options: { includeInactive?: boolean } = {}): Promise<MasterEmployee[]> {
  if (!masterConfigured()) {
    throw new Error(
      "The employee master is not configured for this deployment (MASTER_API_URL / MASTER_API_KEY).",
    );
  }

  const query = [
    ...sources.map((s) => `source=${encodeURIComponent(s)}`),
    ...(options.includeInactive ? ["include_inactive=1"] : []),
  ].join("&");
  const url = `${MASTER_API_URL}/api/master/employees${query ? `?${query}` : ""}`;

  const res = await fetch(url, {
    headers: { "x-master-key": MASTER_API_KEY },
    // A whole-company read is slower than a single lookup, and an import is
    // something HR waits on deliberately rather than a page render.
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`The employee master returned ${res.status}. Please try again in a minute.`);
  }
  const body = (await res.json()) as { employees?: MasterEmployee[] };
  return body.employees ?? [];
}

// ── Picking people with the master's own filters (the trainee-report builder) ────────────────────────────────────────

async function masterGet(path: string, params?: URLSearchParams) {
  if (!masterConfigured()) throw new Error("The employee master is not configured (MASTER_API_URL / MASTER_API_KEY).");
  const query = params?.toString();
  let response: Response;
  try {
    response = await fetch(`${MASTER_API_URL}${path}${query ? `?${query}` : ""}`, { headers: { "x-master-key": MASTER_API_KEY }, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  } catch (error) {
    throw new Error(error instanceof Error && error.name === "TimeoutError" ? "The employee master did not respond in time." : `Could not reach the employee master: ${error instanceof Error ? error.message : "network error"}`);
  }
  if (response.status === 401) throw new Error("The employee master rejected our key (MASTER_API_KEY).");
  if (response.status === 404) throw new Error(`The employee master does not offer ${path}: the portal needs updating.`);
  if (!response.ok) throw new Error(`The employee master returned ${response.status}.`);
  return response.json() as Promise<Record<string, unknown>>;
}

/** The filter names the portal's /master page uses, passed straight through. */
const LIST_FILTERS = ["location", "designation", "company", "cost_centre", "source", "code"];
const ONE_FILTERS = ["q", "doj_from", "doj_to", "dob_from", "dob_to"];

/** Employees matching the /master filters. `picker` trims each to code, name, designation, location and e-mail. */
export async function fetchMasterFiltered(filters: URLSearchParams, picker = true): Promise<MasterEmployee[]> {
  const params = new URLSearchParams();
  if (picker) params.set("fields", "picker");
  for (const key of LIST_FILTERS) for (const value of filters.getAll(key)) if (value) params.append(key, value);
  for (const key of ONE_FILTERS) { const value = filters.get(key); if (value) params.set(key, value); }
  const data = await masterGet("/api/master/employees", params) as { employees?: MasterEmployee[] };
  return Array.isArray(data.employees) ? data.employees : [];
}

/** Full records for exactly these codes, keyed by code. */
export async function fetchMasterByCodes(codes: string[]): Promise<Map<string, MasterEmployee>> {
  const unique = [...new Set(codes.filter(Boolean))];
  if (!unique.length) return new Map();
  const params = new URLSearchParams();
  for (const code of unique) params.append("code", code);
  const rows = await fetchMasterFiltered(params, false);
  return new Map(rows.map((e) => [e.employee_code, e]));
}

export async function fetchMasterFilterOptions() {
  const data = await masterGet("/api/master/filter-options");
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  return { locations: list(data.locations), designations: list(data.designations), companies: list(data.companies), costCentres: list(data.costCentres) };
}
