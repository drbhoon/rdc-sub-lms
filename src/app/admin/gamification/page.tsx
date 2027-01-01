import { Trophy } from "lucide-react";
import { UserRole } from "@prisma/client";
import { saveGamificationSettings } from "@/actions/gamification";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { BadgeMedal } from "@/components/badge-medal";
import { loadGamificationConfig } from "@/lib/gamification";
import { BADGE_FAMILIES, badgeByKey, badgeKey, POINT_RULES, RANKS, TIER_NAMES } from "@/lib/gamification-rules";
import { requireRole } from "@/lib/session";

/** Super Admin: the points, badges, levels and leaderboard settings, as on the old Deeksha portal. */
export default async function GamificationSettingsPage() {
  await requireRole(UserRole.SUPER_ADMIN);
  const config = await loadGamificationConfig();

  return <main className="container">
    <AdminHero icon={Trophy} title="Points and badges" subtitle="Points, badges, levels and the leaderboard every employee sees." />
    <section className="card">
      <ActionForm action={saveGamificationSettings} submitLabel="Save settings">
        <label className="checkbox"><input type="checkbox" name="enabled" defaultChecked={config.enabled} /><strong>Points, badges and the leaderboard are on</strong></label>
        <p className="muted">Everything is worked out from each person&apos;s learning history, so a change here applies to past learning too. Teachers testing a course never earn anything from it. These points are separate from Prerna Stars.</p>

        <fieldset>
          <legend>Points</legend>
          {POINT_RULES.map((rule) => <div className="setting-row" key={rule.key}>
            <label className="checkbox"><input type="checkbox" name={`points.${rule.key}.on`} defaultChecked={config.points[rule.key].on} />{rule.label} gives</label>
            <input type="number" name={`points.${rule.key}.points`} defaultValue={config.points[rule.key].points} min={0} max={100000} aria-label={`Points for: ${rule.label}`} /> <span>points</span>
          </div>)}
          <p className="muted">A test counts once however many times it is retaken. Days are counted from when points started; there is no older record of sign-ins.</p>
        </fieldset>

        <fieldset>
          <legend>Badges</legend>
          {BADGE_FAMILIES.map((family) => <label className="checkbox" key={family.key}>
            <input type="checkbox" name={`badges.${family.key}`} defaultChecked={config.badges[family.key]} />
            {family.title} badges ({family.steps.join(", ")} {family.unit[1]})
          </label>)}
          <p className="muted">Each kind has eight: {TIER_NAMES.join(", ")}.</p>
          <div className="medal-row">{BADGE_FAMILIES.map((family) => <BadgeMedal key={family.key} badge={badgeByKey(badgeKey(family.key, 1))!} size={44} />)}</div>
        </fieldset>

        <fieldset>
          <legend>Levels</legend>
          <p className="muted">Everyone starts at level 1. Whichever rule below is furthest along decides the level.</p>
          {(["points", "courses", "badges"] as const).map((key) => <div className="setting-row" key={key}>
            <label className="checkbox"><input type="checkbox" name={`levels.${key}.on`} defaultChecked={config.levels[key].on} />Up one level every</label>
            <input type="number" name={`levels.${key}.every`} defaultValue={config.levels[key].every} min={1} aria-label={`Level every so many ${key}`} /> <span>{key === "courses" ? "completed courses" : key}</span>
          </div>)}
        </fieldset>

        <fieldset>
          <legend>Leaderboard</legend>
          <p className="muted">Every employee can see the leaderboard. Choose what it can be ranked by.</p>
          {RANKS.map((rank) => <label className="checkbox" key={rank.key}><input type="checkbox" name={`leaderboard.${rank.key}`} defaultChecked={config.leaderboard[rank.key]} />{rank.label}</label>)}
        </fieldset>
      </ActionForm>
    </section>
  </main>;
}
