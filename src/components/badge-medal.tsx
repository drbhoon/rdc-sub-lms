import { Award, BookOpen, CalendarCheck, ClipboardCheck, MessageSquareText, Target, type LucideIcon } from "lucide-react";
import type { BadgeFamilyKey, EarnedBadge } from "@/lib/gamification-rules";

const ICONS: Record<BadgeFamilyKey, LucideIcon> = {
  activity: CalendarCheck,
  learning: BookOpen,
  test: ClipboardCheck,
  perfection: Target,
  survey: MessageSquareText,
  certificate: Award,
};

/**
 * One badge: a round medal for the first four tiers, a shield for the last four (harder ones look different),
 * in the family's colour, darker as the tier rises. A locked badge is grey.
 */
export function BadgeMedal({ badge, locked = false, size = 64 }: { badge: EarnedBadge; locked?: boolean; size?: number }) {
  const Icon = ICONS[badge.family];
  const shade = `color-mix(in srgb, ${badge.colour} ${45 + badge.tier * 7}%, white)`;
  return <figure className={`medal${locked ? " locked" : ""}`} title={`${badge.name}: ${badge.needs} ${badge.unit}${locked ? " (not yet)" : ""}`}>
    <span className={`medal-face ${badge.tier > 4 ? "shield" : "round"}`} style={{ width: size, height: size, background: locked ? "#d7dde5" : shade }} aria-hidden="true">
      <Icon size={Math.round(size * 0.45)} />
      <span className="medal-tier">{badge.tier}</span>
    </span>
    <figcaption><strong>{badge.name}</strong><span>{badge.needs} {badge.unit}</span></figcaption>
  </figure>;
}
