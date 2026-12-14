import { ListChecks } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { uploadKaushalBank, uploadKaushalSetBBank, useBuiltInSetB } from "@/actions/kaushal";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { loadSetB, setBSummary } from "@/lib/kaushal-banks";
import { KAUSHAL_NAME, KAUSHAL_TYPES, SET_A, SET_B, isKaushalType, type KaushalType } from "@/lib/kaushal-rules";
import { requireRole } from "@/lib/session";

const PAGE = 50;

/**
 * The Kaushal question banks for HR: how many questions each certification has in each set, the questions themselves,
 * and the uploads that replace them. Set A has the right answers, so this page is for administrators only.
 */
export default async function KaushalQuestionsPage({ searchParams }: { searchParams: Promise<{ type?: string; set?: string; page?: string }> }) {
  await requireRole(UserRole.ADMIN);
  const query = await searchParams;
  const type: KaushalType = isKaushalType(query.type) ? query.type : KAUSHAL_TYPES[0];
  const set: "A" | "B" = query.set === "B" ? "B" : "A";
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);

  const [setACounts, setBCounts] = await Promise.all([
    db.kaushalQuestion.groupBy({ by: ["type"], _count: { _all: true } }),
    setBSummary(),
  ]);
  const aCount = new Map(setACounts.map((row) => [row.type, row._count._all]));

  const setAList = set === "A"
    ? await db.kaushalQuestion.findMany({ where: { type }, orderBy: { srNo: "asc" }, skip: (page - 1) * PAGE, take: PAGE })
    : [];
  const setBList = set === "B" ? await loadSetB(type) : null;
  const total = set === "A" ? aCount.get(type) ?? 0 : setBList?.rows.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (p: number) => `/admin/kaushal-questions?type=${type}&set=${set}&page=${p}`;
  const hasGroups = set === "B" && (setBList?.rows.some((row) => row.group) ?? false);

  return <main className="container">
    <AdminHero icon={ListChecks} title="Kaushal questions" subtitle={`Set A: ${SET_A.questions} multiple-choice questions dealt at random from the bank. Set B: ${SET_B.questions} subjective questions dealt at random from the bank, answered in the learner's own words and scored by AI.`}>
      <a className="button hero-button" href={withBase(`/api/kaushal/admin/bank.xlsx?type=${type}&set=${set}`)}>Download this bank (Excel)</a>
    </AdminHero>

    <section className="card">
      <h2>What each certification has</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Certification</th><th>Set A (MCQ)</th><th>Set B (subjective)</th></tr></thead>
        <tbody>{KAUSHAL_TYPES.map((t) => {
          const a = aCount.get(t) ?? 0;
          const b = setBCounts[t];
          return <tr key={t}>
            <td><strong>{KAUSHAL_NAME[t]}</strong></td>
            <td>{a ? <Link href={`/admin/kaushal-questions?type=${t}&set=A`}>{a} questions</Link> : <span className="error">None loaded: learners cannot start</span>}</td>
            <td><Link href={`/admin/kaushal-questions?type=${t}&set=B`}>{b.count} questions</Link> <span className="badge">{b.source === "uploaded" ? "Uploaded" : "Built in"}</span></td>
          </tr>;
        })}</tbody>
      </table></div>
    </section>

    <section className="card">
      <h2>Questions</h2>
      <form className="form-row" method="get">
        <label>Certification
          <select name="type" defaultValue={type}>{KAUSHAL_TYPES.map((t) => <option key={t} value={t}>{KAUSHAL_NAME[t]}</option>)}</select>
        </label>
        <label>Set
          <select name="set" defaultValue={set}><option value="A">Set A (MCQ)</option><option value="B">Set B (subjective)</option></select>
        </label>
        <button>Show</button>
      </form>
      <p className="muted">
        {KAUSHAL_NAME[type]}, Set {set}: {total} question{total === 1 ? "" : "s"}
        {set === "B" && setBList ? (setBList.source === "uploaded" ? " (uploaded by HR)" : " (built into the program; upload a file to replace them)") : ""}.
        {" "}Each attempt is dealt {set === "A" ? SET_A.questions : SET_B.questions} of these at random.
        {type === "kaushal_batching" && set === "B" ? " Batching deals 7 from Group 1 (operations and safety) and 3 from Group 2 (maintenance and troubleshooting)." : ""}
      </p>

      {set === "A" && <div className="table-wrap"><table>
        <thead><tr><th>#</th><th>Question and options</th><th>Answer</th><th>Seconds</th></tr></thead>
        <tbody>
          {setAList.map((q) => <tr key={q.id}>
            <td>{q.srNo}</td>
            <td style={{ whiteSpace: "pre-wrap" }}>{q.question}
              {(["A", "B", "C", "D"] as const).map((letter) => {
                const text = { A: q.optionA, B: q.optionB, C: q.optionC, D: q.optionD }[letter];
                return <div key={letter} className="muted" style={q.correctOption === letter ? { fontWeight: 700 } : undefined}>{letter}. {text}</div>;
              })}
            </td>
            <td><span className="badge">{q.correctOption}</span></td>
            <td>{q.timeSeconds}</td>
          </tr>)}
          {!setAList.length && <tr><td colSpan={4} className="muted">No Set A questions are loaded for {KAUSHAL_NAME[type]}. Upload them below.</td></tr>}
        </tbody>
      </table></div>}

      {set === "B" && setBList && <div className="table-wrap"><table>
        <thead><tr><th>#</th><th>Question</th>{hasGroups && <th>Group</th>}</tr></thead>
        <tbody>{setBList.rows.slice((page - 1) * PAGE, page * PAGE).map((row) => <tr key={row.srNo}>
          <td>{row.srNo}</td>
          <td style={{ whiteSpace: "pre-wrap" }}>{row.text}</td>
          {hasGroups && <td>{row.group ?? "—"}</td>}
        </tr>)}</tbody>
      </table></div>}

      {pages > 1 && <p className="button-row">
        {page > 1 && <Link className="button secondary" href={link(page - 1)}>Previous</Link>}
        <span className="muted">Page {page} of {pages}</span>
        {page < pages && <Link className="button secondary" href={link(page + 1)}>Next</Link>}
      </p>}
    </section>

    <section className="card">
      <h2>Upload Set A questions</h2>
      <p className="muted">An Excel or CSV file with the columns Sr. No., Question, Option A to D, Answer Option and Time Seconds. It replaces that certification&apos;s Set A bank. Tests already started keep the questions they were dealt. Use &quot;Download this bank&quot; above as a template.</p>
      <ActionForm action={uploadKaushalBank} submitLabel="Upload and replace Set A">
        <label>Replace Set A for
          <select name="type" defaultValue={type}>{KAUSHAL_TYPES.map((t) => <option key={t} value={t}>{KAUSHAL_NAME[t]}</option>)}</select>
        </label>
        <label>Question file<input type="file" name="file" accept=".csv,.xlsx,.xls" required /></label>
      </ActionForm>
    </section>

    <section className="card">
      <h2>Upload Set B questions</h2>
      <p className="muted">An Excel or CSV file with the columns Sr. No. (optional), Question and Group (optional, 1 or 2). At least {SET_B.questions} questions. It replaces that certification&apos;s Set B bank; learners who are already in Set B keep the ten they were dealt. For Batching, keep the Group column (1 = operations and safety, 2 = maintenance and troubleshooting) to keep the 7 + 3 balance; without it ten are drawn at random. Choose Set B above and use &quot;Download this bank&quot; as a template.</p>
      <ActionForm action={uploadKaushalSetBBank} submitLabel="Upload and replace Set B">
        <label>Replace Set B for
          <select name="type" defaultValue={type}>{KAUSHAL_TYPES.map((t) => <option key={t} value={t}>{KAUSHAL_NAME[t]}</option>)}</select>
        </label>
        <label>Question file<input type="file" name="file" accept=".csv,.xlsx,.xls" required /></label>
      </ActionForm>
      {setBCounts[type].source === "uploaded" && <ConfirmFormButton action={useBuiltInSetB} fields={{ type }} label={`Go back to the built-in ${KAUSHAL_NAME[type]} Set B questions`}
        question={`Remove the uploaded Set B bank for ${KAUSHAL_NAME[type]} and use the built-in questions again?`} />}
    </section>
  </main>;
}
