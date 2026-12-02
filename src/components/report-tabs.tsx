import Link from "next/link";
import { ColumnFilters } from "@/components/column-filters";

const SECTIONS = [
  { href: "/admin/reports", label: "General" },
  { href: "/admin/reports/assessment", label: "Assessment" },
  { href: "/admin/reports/feedback", label: "Feedback" },
  { href: "/admin/reports/custom", label: "Custom" },
  { href: "/admin/reports/infographic", label: "Infographic" },
  { href: "/admin/reports/reels", label: "Reels" },
] as const;

/** The strip that moves between the report pages: one list, so every report page offers the same ones. */
export function ReportTabs({ active }: { active: (typeof SECTIONS)[number]["href"] }) {
  return <>
    <nav className="report-tabs" aria-label="Report sections">
      {SECTIONS.map((section) => <Link key={section.href} href={section.href} className={section.href === active ? "active" : undefined} aria-current={section.href === active ? "page" : undefined}>{section.label}</Link>)}
    </nav>
    {/* Every report page carries this strip, so this is what gives all their tables Excel-style column filters. */}
    <ColumnFilters />
  </>;
}
