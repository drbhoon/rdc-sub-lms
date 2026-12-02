/** The logic behind the Excel-style column filters on the report tables: reading a cell, comparing two, and filtering. No DOM in here, so it is tested on its own. */

export const BLANK = "(Blanks)";

/** What a cell shows, on one line: line breaks (a name over its code) become " · ". */
export function cellText(raw: string): string {
  return raw.replace(/\s*[\r\n]+\s*/g, " · ").replace(/\s+/g, " ").trim();
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date such as "18 Sept 2026" or "08 Oct 2026, 3:15 pm IST" as a number that sorts in time order, or null if the text is not a date. */
export function dateValue(text: string): number | null {
  const match = /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})(?:,? (\d{1,2}):(\d{2})(?::\d{2})? ?([ap]m)?)?/i.exec(text);
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].slice(0, 3).toLowerCase());
  if (month < 0) return null;
  let hour = match[4] ? Number(match[4]) : 0;
  if (match[6]) hour = (hour % 12) + (match[6].toLowerCase() === "pm" ? 12 : 0);
  return Date.UTC(Number(match[3]), month, Number(match[1]), hour, match[5] ? Number(match[5]) : 0);
}

/** A number such as "72", "72%", "1,250" or "3/4 lessons" (its first number), or null. */
export function numberValue(text: string): number | null {
  const match = /^-?\d[\d,]*(?:\.\d+)?/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[0].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

type Kind = "number" | "date" | "text";

/** How a column should be sorted: by number or by date when every filled cell is one, otherwise as text. */
export function columnKind(values: string[]): Kind {
  const filled = values.filter((value) => value !== "");
  if (!filled.length) return "text";
  // A number only counts when the whole cell is the number (optionally with a % or a unit-less tail like "4/4"), so "Class Room 01" or "2087850 Ravi" stays text.
  if (filled.every((value) => /^-?\d[\d,]*(?:\.\d+)?\s*%?$/.test(value))) return "number";
  if (filled.every((value) => dateValue(value) !== null)) return "date";
  return "text";
}

/** Compare two cells of one column for sorting. Blank cells always go last, as in Excel. */
export function compareCells(a: string, b: string, kind: Kind, direction: 1 | -1): number {
  if (a === "" && b === "") return 0;
  if (a === "") return 1;
  if (b === "") return -1;
  let result: number;
  if (kind === "number") result = (numberValue(a) ?? 0) - (numberValue(b) ?? 0);
  else if (kind === "date") result = (dateValue(a) ?? 0) - (dateValue(b) ?? 0);
  else result = a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  return result * direction;
}

/** The values a column holds, each once, in a sensible order, with "(Blanks)" last when any cell is empty. */
export function distinctValues(values: string[], kind: Kind): string[] {
  const unique = [...new Set(values)];
  const filled = unique.filter((value) => value !== "").sort((a, b) => compareCells(a, b, kind, 1));
  return unique.includes("") ? [...filled, ""] : filled;
}

export function labelOf(value: string): string {
  return value === "" ? BLANK : value;
}

/** Does a row pass? `filters` maps a column to the values it still allows; a column with no entry allows everything. */
export function rowPasses(cells: string[], filters: Map<number, Set<string>>): boolean {
  for (const [column, allowed] of filters) {
    if (!allowed.has(cells[column] ?? "")) return false;
  }
  return true;
}
