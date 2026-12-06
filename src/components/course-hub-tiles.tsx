import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export type HubTile = {
  key: string;
  label: string;
  /** One line under the label: what is in there right now ("3 modules", "Not enabled"). */
  stat: string;
  icon: LucideIcon;
  /** "Module 1" / "Module 2": the part of the course the tile belongs to. */
  tag?: string;
  /** Drawn quieter, for something not switched on yet. */
  dim?: boolean;
};

/**
 * The row of tiles at the top of a course's admin page. Each one opens one part of the page (`?view=`), so the page is
 * one screen of work instead of a long scroll; the address says which part is open, so a saved form comes back to it.
 */
export function CourseHubTiles({ basePath, current, tiles }: { basePath: string; current: string; tiles: HubTile[] }) {
  return <nav className="hub-tiles" aria-label="Course sections">
    {tiles.map(({ key, label, stat, icon: Icon, tag, dim }) => <Link
      key={key}
      href={`${basePath}?view=${key}`}
      className={`hub-tile${key === current ? " active" : ""}${dim ? " dim" : ""}${tag === "Module 2" ? " module-two" : ""}`}
      aria-current={key === current ? "page" : undefined}
    >
      {tag && <span className="hub-tag">{tag}</span>}
      <Icon size={22} aria-hidden="true" />
      <strong>{label}</strong>
      <span className="hub-stat">{stat}</span>
    </Link>)}
  </nav>;
}
