import Link from "next/link";
import { ALPHABET } from "@/lib/alpha-index";

/**
 * A row of letters above a list of people: choosing one shows only the names that start with it, and a letter with
 * nobody under it is greyed out. These are links (the list is filtered on the server), not tabs.
 */
export function AlphaIndex({ counts, active, hrefFor, total }: {
  counts: Map<string, number>;
  /** The chosen letter, or "" for everyone. */
  active: string;
  hrefFor: (letter: string) => string;
  total: number;
}) {
  const letters = counts.get("#") ? ["#", ...ALPHABET] : ALPHABET;
  return <nav className="alpha-index" aria-label="Show names starting with">
    <Link href={hrefFor("")} className={active === "" ? "active" : undefined} aria-current={active === "" ? "true" : undefined}>All <small>{total}</small></Link>
    {letters.map((letter) => {
      const count = counts.get(letter) ?? 0;
      if (!count) return <span key={letter} className="empty" aria-hidden="true">{letter}</span>;
      return <Link key={letter} href={hrefFor(letter)} className={active === letter ? "active" : undefined} aria-current={active === letter ? "true" : undefined} title={`${count} starting with ${letter}`}>{letter}</Link>;
    })}
  </nav>;
}
