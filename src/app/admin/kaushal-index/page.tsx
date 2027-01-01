import { Factory } from "lucide-react";
import { UserRole } from "@prisma/client";
import { AdminHero } from "@/components/admin-ui";
import { withBase } from "@/lib/base-path";
import { FUNCTIONS, FUNCTION_NAME } from "@/lib/kaushal-scheme";
import { kaushalRoster, plantIndex } from "@/lib/kaushal-standing";
import { requireRole } from "@/lib/session";

/** Plant-wise Kaushal index (the average of its people's Kaushal scores), for SARTAJ. */
export default async function KaushalIndexPage() {
  await requireRole(UserRole.ADMIN);
  const { members } = await kaushalRoster();
  const { plants, overall } = plantIndex(members);
  return <main className="container wide">
    <AdminHero icon={Factory} title="Kaushal plant index" subtitle="Each plant's Kaushal index: the average Kaushal score of its people. Used in SARTAJ." />
    <section className="card">
      <p><a className="button" href={withBase("/api/kaushal-scheme/plants.xlsx")}>Download for SARTAJ (Excel)</a> <span className="muted">All plants: <strong>{overall ?? "-"}</strong> from {plants.reduce((sum, plant) => sum + plant.people, 0)} people (Sales trainees are not in the index).</span></p>
      <p className="muted">Green 5, Yellow 3, Red 1 per function; a person&apos;s score is the average of the three; a plant&apos;s index is the average of its people. G / Y / R = how many people are Green, Yellow and Red.</p>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>Plant</th><th>People</th><th>Kaushal index</th>{FUNCTIONS.map((fn) => <th key={fn}>{FUNCTION_NAME[fn]}<br /><span className="muted">G / Y / R</span></th>)}</tr></thead>
        <tbody>
          {plants.map((plant) => <tr key={plant.key}>
            <td><strong>{plant.plant}</strong>{plant.plantCode && <><br /><span className="muted">{plant.plantCode}</span></>}</td>
            <td>{plant.people}</td>
            <td><strong className={plant.index >= 3.5 ? "result-pass" : plant.index < 2 ? "result-fail" : undefined}>{plant.index}</strong></td>
            {FUNCTIONS.map((fn) => <td key={fn}>{plant.counts[fn].GREEN} / {plant.counts[fn].YELLOW} / {plant.counts[fn].RED}</td>)}
          </tr>)}
          {!plants.length && <tr><td colSpan={6}>Nobody is in Kaushal yet.</td></tr>}
        </tbody>
      </table></div>
    </section>
  </main>;
}
