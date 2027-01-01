/**
 * Reading the Kaushal Index workbook HR kept in Excel before the LMS (e.g. "Kaushal 2026-Sept 26.xlsx") as starting
 * colours. No database here, so the rules can be tested.
 *
 * Dr Bhoon's answers of 2027-01-01:
 *  - the colour comes from the "Viva Score" (out of 30) per function: 23 or more Green, 19 to 22 Yellow, below 19 Red;
 *    "Failed" is Red; blank, Pending, Not Joined, Reappear and NA mean not taken (no colour);
 *  - only VISIBLE sheets are read. His published index is built from the visible "Main" sheet; the hidden sheets are
 *    older copies that disagree with it (and with each other), so a hidden sheet only loads once HR unhides it.
 * Relative imports only: vitest runs this without the @/ alias.
 */
import { FUNCTIONS, type Colour, type KaushalFunction } from "./kaushal-scheme";

/** Viva marks out of 30 at which a function is Green / Yellow (23/30 = 76.7%, 19/30 = 63.3%). */
export const VIVA_GREEN_FROM = 23;
export const VIVA_YELLOW_FROM = 19;

const RANK: Record<Colour, number> = { GREEN: 3, YELLOW: 2, RED: 1 };

/** One cell of the Viva Score columns as a colour; null = not taken. */
export function vivaColour(raw: string): Colour | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^fail/i.test(text)) return "RED";
  const value = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  if (value >= VIVA_GREEN_FROM) return "GREEN";
  if (value >= VIVA_YELLOW_FROM) return "YELLOW";
  return "RED";
}

export type IndexSheet = { name: string; visible: boolean; rows: string[][] };
export type IndexPerson = { code: string; colours: Partial<Record<KaushalFunction, Colour>> };
export type IndexRead = {
  people: IndexPerson[];
  /** Visible sheets that had Employee Code and Viva Score columns. */
  sheetsRead: string[];
  /** Hidden sheets that had them, left out. */
  hiddenSkipped: string[];
  /** Codes found on more than one visible sheet with different colours (the better colour is kept). */
  conflicts: string[];
};

const FUNCTION_WORD: Record<KaushalFunction, RegExp> = { batching: /^batch/i, materials: /^material/i, technical: /^tech/i };

/** Where the code and the three viva columns are: a header row with "Viva Score" above one with "Employee Code". */
function findColumns(rows: string[][]): { headerRow: number; code: number; viva: Partial<Record<KaushalFunction, number>> } | null {
  for (let r = 0; r + 1 < Math.min(rows.length, 6); r++) {
    const top = rows[r], sub = rows[r + 1];
    const code = sub.findIndex((cell) => /^employee\s*code$/i.test(cell.trim()));
    if (code < 0) continue;
    const viva: Partial<Record<KaushalFunction, number>> = {};
    // A merged "Viva Score" heading repeats over its columns; a lone one sits over the first (the others are blank).
    let inViva = false;
    for (let c = 0; c < sub.length; c++) {
      const heading = (top[c] ?? "").trim();
      if (heading) inViva = /^viva\s*score/i.test(heading);
      if (!inViva) continue;
      const fn = FUNCTIONS.find((key) => FUNCTION_WORD[key].test((sub[c] ?? "").trim()));
      if (fn && viva[fn] === undefined) viva[fn] = c;
    }
    if (Object.keys(viva).length) return { headerRow: r + 1, code, viva };
  }
  return null;
}

/** Whether a workbook looks like the Kaushal Index workbook rather than the plain status template. */
export const isKaushalIndexWorkbook = (sheets: IndexSheet[]) => sheets.some((sheet) => findColumns(sheet.rows) !== null);

export function readKaushalIndex(sheets: IndexSheet[]): IndexRead {
  const byCode = new Map<string, IndexPerson>();
  const conflicts = new Set<string>();
  const sheetsRead: string[] = [];
  const hiddenSkipped: string[] = [];
  for (const sheet of sheets) {
    const columns = findColumns(sheet.rows);
    if (!columns) continue;
    if (!sheet.visible) { hiddenSkipped.push(sheet.name); continue; }
    sheetsRead.push(sheet.name);
    for (const row of sheet.rows.slice(columns.headerRow + 1)) {
      const code = (row[columns.code] ?? "").trim().toUpperCase();
      if (!code) continue;
      const person = byCode.get(code) ?? { code, colours: {} };
      const seen = byCode.has(code);
      for (const fn of FUNCTIONS) {
        const column = columns.viva[fn];
        if (column === undefined) continue;
        const colour = vivaColour(row[column] ?? "");
        const before = person.colours[fn];
        if (seen && (before ?? null) !== colour) conflicts.add(code);
        if (colour && (!before || RANK[colour] > RANK[before])) person.colours[fn] = colour;
      }
      byCode.set(code, person);
    }
  }
  return { people: [...byCode.values()], sheetsRead, hiddenSkipped, conflicts: [...conflicts] };
}
