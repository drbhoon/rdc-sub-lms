"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { clearBoardCache, markCongratsSeen, myAchievements } from "@/lib/gamification";
import { BADGE_FAMILIES, POINT_RULES, RANKS, normaliseConfig, type GamificationConfig } from "@/lib/gamification-rules";
import { requireRole, requireUser } from "@/lib/session";

/** The person closed their "Congratulations!" message: remember where they stand now. */
export async function dismissCongrats() {
  const user = await requireUser();
  if (!user.employeeId || user.viewingAs) return;
  const { standing } = await myAchievements(user.employeeId, { checkCertificates: false });
  await markCongratsSeen(user.employeeId, standing);
}

/** Super Admin: points per action, badge families, level rules and what the leaderboard ranks by. */
export async function saveGamificationSettings(_: { message?: string }, formData: FormData): Promise<{ message?: string }> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const on = (name: string) => formData.get(name) === "on";
  const number = (name: string) => Number(formData.get(name));
  const raw: GamificationConfig = {
    enabled: on("enabled"),
    points: Object.fromEntries(POINT_RULES.map(({ key }) => [key, { on: on(`points.${key}.on`), points: number(`points.${key}.points`) }])) as GamificationConfig["points"],
    badges: Object.fromEntries(BADGE_FAMILIES.map(({ key }) => [key, on(`badges.${key}`)])) as GamificationConfig["badges"],
    levels: {
      points: { on: on("levels.points.on"), every: number("levels.points.every") },
      courses: { on: on("levels.courses.on"), every: number("levels.courses.every") },
      badges: { on: on("levels.badges.on"), every: number("levels.badges.every") },
    },
    leaderboard: Object.fromEntries(RANKS.map(({ key }) => [key, on(`leaderboard.${key}`)])) as GamificationConfig["leaderboard"],
  };
  const config = normaliseConfig(raw);
  if (config.enabled && !RANKS.some(({ key }) => config.leaderboard[key])) return { message: "Tick at least one way to rank the leaderboard." };
  await db.gamificationSettings.upsert({
    where: { id: "default" },
    create: { id: "default", config, updatedById: actor.id },
    update: { config, updatedById: actor.id },
  });
  clearBoardCache();
  await audit(actor.id, "GAMIFICATION_SETTINGS_SAVED", "GamificationSettings", "default", config);
  revalidatePath("/admin/gamification");
  revalidatePath("/learn/leaderboard");
  revalidatePath("/learn/achievements");
  return { message: "Saved. Points, badges and levels are worked out again from everyone's learning with these settings." };
}
