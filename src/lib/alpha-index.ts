/**
 * An A to Z index over a list of names: which letters have people, how many, and what a chosen letter means.
 * Pure, so it can be tested without a database. A name that does not start with a letter (a number, a symbol)
 * falls under "#".
 */
export const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function firstLetter(name: string): string {
  const letter = name.trim().charAt(0).toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : "#";
}

/** The letter asked for in a URL, or "" (everyone) if it is not one. */
export function parseLetter(value: unknown): string {
  const text = String(value ?? "").trim().toUpperCase();
  return text === "#" || /^[A-Z]$/.test(text) ? text : "";
}

/** How many names fall under each letter. */
export function countByLetter(names: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(firstLetter(name), (counts.get(firstLetter(name)) ?? 0) + 1);
  return counts;
}
