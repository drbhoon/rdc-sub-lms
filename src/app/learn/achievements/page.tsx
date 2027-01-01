import Link from "next/link";
import { Trophy } from "lucide-react";
import { BadgeMedal } from "@/components/badge-medal";
import { boardRowsWithMe, myAchievements, rankBoard } from "@/lib/gamification";
import { BADGE_FAMILIES, badgeByKey, badgeKey, badgeProgress, levelFor, pointLines, TIER_NAMES } from "@/lib/gamification-rules";
import { requireUser } from "@/lib/session";

/** The person's own points, level and badges, and what earns the next ones. */
export default async function AchievementsPage() {
  const user = await requireUser();
  if (!user.employeeId) {
    return <main className="container"><h1>My points and badges</h1><div className="card"><p>Your sign-in is not linked to an employee record, so there are no points to show.</p></div></main>;
  }
  // Viewing as a learner writes nothing, so their certificates are not checked again then.
  const { config, counts, standing } = await myAchievements(user.employeeId, { checkCertificates: !user.viewingAs });
  if (!config.enabled) {
    return <main className="container"><h1>My points and badges</h1><div className="card"><p>Points and badges are switched off at the moment.</p></div></main>;
  }
  const lines = pointLines(counts, config);
  const level = levelFor(standing.points, counts.courses, standing.badges, config);
  const families = badgeProgress(counts, config);
  const place = config.leaderboard.points ? rankBoard(await boardRowsWithMe(config, user.employeeId, standing), "points").find((row) => row.employeeId === user.employeeId)?.rank : undefined;

  return <main className="container">
    <header className="home-head">
      <h1>My points and badges</h1>
      <p className="muted">Earned from your learning on Deeksha-II, including everything you did before points started.</p>
    </header>

    <section className="score-strip">
      <div className="score-box"><span>Points</span><strong>{standing.points.toLocaleString("en-IN")}</strong></div>
      <div className="score-box"><span>Level</span><strong>{standing.level}</strong></div>
      <div className="score-box"><span>Badges</span><strong>{standing.badges}</strong></div>
      <div className="score-box"><span>Leaderboard</span><strong>{place ? `#${place}` : "-"}</strong><Link href="/learn/leaderboard"><Trophy size={14} aria-hidden="true" /> See it</Link></div>
    </section>

    <section className="card">
      <h2>Points</h2>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>For</th><th>Done</th><th>Points each</th><th>Points</th></tr></thead>
        <tbody>
          {lines.map((line) => <tr key={line.key}><td>{line.label}</td><td>{line.count}</td><td>{line.each}</td><td><strong>{line.points.toLocaleString("en-IN")}</strong></td></tr>)}
          <tr><td colSpan={3}><strong>Total</strong></td><td><strong>{standing.points.toLocaleString("en-IN")}</strong></td></tr>
        </tbody>
      </table></div>
      {level.next.length > 0 && <p className="muted">Level {level.level + 1} comes with any one of: {level.next.join("; ")}.</p>}
    </section>

    <section className="card">
      <h2>Badges</h2>
      <p className="muted">Each kind has eight badges, from {TIER_NAMES[0]} to {TIER_NAMES[7]}: easy at first, harder as you go.</p>
      {families.map(({ family, have, earned, next }) => <div className="badge-family" key={family.key}>
        <h3>{family.title} <span className="muted">({have} {have === 1 ? family.unit[0] : family.unit[1]}{family.key === "activity" ? ", counted from when points started" : ""})</span></h3>
        <div className="medal-row">
          {family.steps.map((_, index) => <BadgeMedal key={index} badge={badgeByKey(badgeKey(family.key, index + 1))!} locked={index >= earned.length} size={52} />)}
        </div>
        {next && <p className="muted">Next: {next.name} at {next.needs} {next.unit}.</p>}
      </div>)}
      {!families.length && <p>No badges are switched on.</p>}
      {families.length < BADGE_FAMILIES.length && <p className="muted">Some kinds of badge are switched off.</p>}
    </section>
  </main>;
}
