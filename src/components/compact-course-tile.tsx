import Link from "next/link";
import type { ReactNode } from "react";

/**
 * A course in a long list: one small line, "Behavioral - Negotiation Skills". Pointing at it (or tabbing to it) opens
 * the full tile over it, with its links still usable. On a phone, where nothing can be pointed at, the line opens the
 * course. `children` is the full tile.
 */
export function CompactCourseTile({ href, category, title, cover, inactive, children }: {
  href: string;
  category: string;
  title: string;
  cover: string;
  inactive: boolean;
  children: ReactNode;
}) {
  return <div className={`compact-tile${inactive ? " inactive-card" : ""}`}>
    <Link className="compact-line" href={href} title={`${category} - ${title}`}>
      <span className="compact-swatch" style={{ background: cover }} aria-hidden="true" />
      <span className="compact-text"><strong>{category}</strong> - {title}</span>
      {inactive && <span className="compact-flag">Inactive</span>}
    </Link>
    <div className="compact-pop">{children}</div>
  </div>;
}
