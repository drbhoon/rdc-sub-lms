import Link from "next/link";
import { after } from "next/server";
import { RankBySelect } from "@/components/rank-by-select";
import { boardRowsWithMe, checkCertificates, loadGamificationConfig, rankBoard, type BoardRow } from "@/lib/gamification";
import { podiumPlaces, RANKS, type RankKey } from "@/lib/gamification-rules";
import { requireUser } from "@/lib/session";

const SHOWN = 100;

/** Every figure is shown on every row (Dr Bhoon, 2027-01-01); "Rank by" only orders the board and highlights its column. */
const COLUMN: Record<RankKey, string> = { points: "Points", level: "Level", badges: "Badges", courses: "Courses", certificates: "Certificates" };
const BOARD_VALUE: Record<RankKey, (row: BoardRow) => number> = {
  points: (row) => row.points, level: (row) => row.level, badges: (row) => row.badges, courses: (row) => row.courses, certificates: (row) => row.certificates,
};

/**
 * The leaderboard every RDC employee can see (Dr Bhoon, 2027-01-01): a podium with one block for each of the top three
 * places and a table with every figure, ranked by points, level, badges, courses completed or certificates. People with
 * the same score share a place. Only master employees are on it (see boardRows).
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
  const podium = podiumPlaces(ranked);
  const number = (value: number) => value.toLocaleString("en-IN");
  const unit = (value: number) => by.key === "points" ? (value === 1 ? "point" : "points") : by.key === "level" ? "" : by.label.toLowerCase();
  const sortClass = (key: RankKey) => key === by.key ? "board-num board-sort" : "board-num";
  const row = (entry: (typeof ranked)[number], me: boolean) => <tr key={entry.employeeId} className={me ? "board-me" : undefined}>
    <td><span className={`rank-gem rank-${Math.min(entry.rank, 4)}`}>{entry.rank}</span></td>
    <td><strong>{entry.name}</strong>{me && <span className="muted"> (you)</span>}{entry.designation && <span className="board-sub">{entry.designation}</span>}</td>
    <td className="board-wide">{entry.company}</td>
    <td className="board-wide">{entry.location ?? <span className="muted">-</span>}</td>
    {choices.map((rank) => <td key={rank.key} className={sortClass(rank.key)}>{number(BOARD_VALUE[rank.key](entry))}</td>)}
  </tr>;

  return <main className="container">
    <header className="home-head">
      <h1>Leaderboard</h1>
      <p className="muted">RDC employees learning on Deeksha-II. <Link href="/learn/achievements">See my points and badges</Link></p>
    </header>

    <section className="card">
      <div className="board-head">
        <RankBySelect value={by.key} options={choices} />
        <span className="muted">{mine
          ? `You are #${mine.rank} of ${ranked.length} by ${by.label.toLowerCase()}.`
          : `${number(ranked.length)} people on the board. It shows employees from the Employee Master.`}</span>
      </div>

      {podium.length > 0 && <ol className="podium" aria-label="Top three places">
        {[podium[1], podium[0], podium[2]].map((place, index) => place && <li key={place.rank} className={`podium-step place-${place.rank}${index === 1 ? " middle" : ""}`}>
          <strong className="podium-name">{place.first.name}</strong>
          {place.others > 0 && <span className="podium-others">+{number(place.others)} {place.others === 1 ? "other" : "others"}</span>}
          <span className="podium-value">{by.key === "level" ? `Level ${place.value}` : `${number(place.value)} ${unit(place.value)}`}</span>
          <span className="podium-block" aria-hidden="true">{place.rank}</span>
        </li>)}
      </ol>}

      <div className="table-wrap"><table className="table-compact board-table">
        <thead><tr>
          <th>#</th><th>Name</th><th className="board-wide">Company</th><th className="board-wide">Location</th>
          {choices.map((rank) => <th key={rank.key} className={sortClass(rank.key)}>{COLUMN[rank.key]}</th>)}
        </tr></thead>
        <tbody>
          {ranked.slice(0, SHOWN).map((entry) => row(entry, entry.employeeId === user.employeeId))}
          {mine && !ranked.slice(0, SHOWN).includes(mine) && row(mine, true)}
          {!ranked.length && <tr><td colSpan={4 + choices.length}>Nobody is on this board yet.</td></tr>}
        </tbody>
      </table></div>
      {ranked.length > SHOWN && <p className="muted">Showing the top {SHOWN} of {number(ranked.length)}.</p>}
    </section>
  </main>;
}
