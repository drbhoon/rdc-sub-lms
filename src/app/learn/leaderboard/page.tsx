import Link from "next/link";
import { after } from "next/server";
import { RankBySelect } from "@/components/rank-by-select";
import { boardRowsWithMe, checkCertificates, loadGamificationConfig, rankBoard } from "@/lib/gamification";
import { RANKS, type RankKey } from "@/lib/gamification-rules";
import { requireUser } from "@/lib/session";

const SHOWN = 100;

/**
 * The leaderboard every RDC employee can see (Dr Bhoon, 2027-01-01): a podium for the top three and a table,
 * ranked by points, level, badges, courses completed or certificates. People with the same score share a place.
 */
export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const user = await requireUser();
  const config = await loadGamificationConfig();
  const choices = RANKS.filter((rank) => config.leaderboard[rank.key]);
  if (!config.enabled || !choices.length) {
    return <main className="container"><h1>Leaderboard</h1><div className="card"><p>The leaderboard is switched off at the moment.</p></div></main>;
  }
  const asked = (await searchParams).by as RankKey | undefined;
  const by = choices.find((rank) => rank.key === asked) ?? choices[0];
  const ranked = rankBoard(await boardRowsWithMe(config, user.employeeId), by.key);
  // Certificates take the longest to check, so a batch of everyone's is looked at after the page has gone.
  if (!user.viewingAs) after(() => checkCertificates(undefined, 100).catch((error) => console.error("[gamification] background certificate check", error)));
  const mine = user.employeeId ? ranked.find((row) => row.employeeId === user.employeeId) : undefined;
  const podium = ranked.slice(0, 3);
  const valueText = (value: number) => value.toLocaleString("en-IN");

  return <main className="container">
    <header className="home-head">
      <h1>Leaderboard</h1>
      <p className="muted">Everyone at RDC who is learning on Deeksha-II. <Link href="/learn/achievements">See my points and badges</Link></p>
    </header>

    <section className="card">
      <div className="board-head">
        <RankBySelect value={by.key} options={choices} />
        <span className="muted">{mine ? `You are #${mine.rank} of ${ranked.length} by ${by.label.toLowerCase()}.` : `${ranked.length} people on the board.`}</span>
      </div>

      {podium.length > 0 && <ol className="podium" aria-label="Top three">
        {[podium[1], podium[0], podium[2]].map((row, index) => row && <li key={row.employeeId} className={`podium-step place-${row.rank > 3 ? 3 : row.rank}${index === 1 ? " middle" : ""}`}>
          <strong className="podium-name">{row.name}</strong>
          <span className="podium-value">{valueText(row.value)} {by.key === "points" ? "points" : by.label.toLowerCase()}</span>
          <span className="podium-block" aria-hidden="true">{row.rank}</span>
        </li>)}
      </ol>}

      <div className="table-wrap"><table className="table-compact board-table">
        <thead><tr><th>#</th><th>Name</th><th className="board-wide">Company</th><th className="board-wide">Location</th><th>{by.label}</th></tr></thead>
        <tbody>
          {ranked.slice(0, SHOWN).map((row) => <tr key={row.employeeId} className={row.employeeId === user.employeeId ? "board-me" : undefined}>
            <td><span className={`rank-gem rank-${Math.min(row.rank, 4)}`}>{row.rank}</span></td>
            <td><strong>{row.name}</strong>{row.employeeId === user.employeeId && <span className="muted"> (you)</span>}</td>
            <td className="board-wide">{row.company}</td>
            <td className="board-wide">{row.location ?? <span className="muted">-</span>}</td>
            <td><strong>{valueText(row.value)}</strong></td>
          </tr>)}
          {mine && mine.rank > SHOWN && <tr className="board-me"><td><span className="rank-gem rank-4">{mine.rank}</span></td><td><strong>{mine.name}</strong> <span className="muted">(you)</span></td><td className="board-wide">{mine.company}</td><td className="board-wide">{mine.location ?? "-"}</td><td><strong>{valueText(mine.value)}</strong></td></tr>}
          {!ranked.length && <tr><td colSpan={5}>Nobody is on this board yet.</td></tr>}
        </tbody>
      </table></div>
      {ranked.length > SHOWN && <p className="muted">Showing the top {SHOWN} of {ranked.length}.</p>}
    </section>
  </main>;
}
