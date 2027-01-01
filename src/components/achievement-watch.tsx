import { CongratsDialog } from "@/components/congrats-dialog";
import { myAchievements, pendingCongrats, recordActiveDay } from "@/lib/gamification";
import { badgeByKey } from "@/lib/gamification-rules";

/**
 * Rendered on every page for a signed-in employee (inside Suspense, so it never holds the page up): notes today
 * as a day active, and shows "Congratulations!" when there are new points, a badge or a level since last time.
 * Nothing at all while an administrator is viewing as a learner.
 */
export async function AchievementWatch({ employeeId, viewingAs }: { employeeId: string; viewingAs: boolean }) {
  if (viewingAs) return null;
  const lines = await congratsLines(employeeId);
  return lines ? <CongratsDialog key={lines.join("|")} title="Congratulations!" lines={lines} /> : null;
}

/** The lines of the message, or null when there is nothing new (or the check failed: it never breaks a page). */
async function congratsLines(employeeId: string): Promise<string[] | null> {
  try {
    await recordActiveDay(employeeId);
    const { config, standing } = await myAchievements(employeeId, { checkCertificates: false });
    if (!config.enabled) return null;
    const news = await pendingCongrats(employeeId, standing);
    if (!news) return null;
    const lines: string[] = [];
    if (news.first) {
      lines.push(`Deeksha-II now gives points and badges. Your learning so far has earned you ${news.points.toLocaleString("en-IN")} points and ${news.badges} badge${news.badges === 1 ? "" : "s"}, at level ${news.level}.`);
    } else {
      if (news.pointsGained > 0) lines.push(`You earned ${news.pointsGained.toLocaleString("en-IN")} points. You now have ${news.points.toLocaleString("en-IN")}.`);
      for (const key of news.newBadges.slice(0, 5)) {
        const badge = badgeByKey(key);
        if (badge) lines.push(`New badge: ${badge.name} (${badge.needs} ${badge.unit}).`);
      }
      if (news.newBadges.length > 5) lines.push(`And ${news.newBadges.length - 5} more badges.`);
      if (news.levelUp) lines.push(`You reached level ${news.level}.`);
    }
    return lines;
  } catch (error) {
    console.error("[gamification] could not check achievements", error);
    return null;
  }
}
