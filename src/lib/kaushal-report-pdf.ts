import fontkit from "@pdf-lib/fontkit";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { SetAMarked } from "@/lib/kaushal-attempts";
import { KAUSHAL_NAME, SET_A, SET_B, VERDICT_LABEL, summarize, type KaushalType, type Verdict } from "@/lib/kaushal-rules";
import type { SetBEvaluation } from "@/lib/kaushal-ai";
import { formatIst } from "@/lib/ist";

/** What the report needs of one attempt. */
export type ReportInput = {
  type: string;
  candidateName: string;
  employeeCode: string | null;
  qualification: string | null;
  takenAt: Date;
  status: string;
  setAResult: SetAMarked | null;
  evaluation: SetBEvaluation | null;
  evalStatus: string | null;
  /** Answers as given, for an attempt that was never scored. */
  answers: { question: string; answer: string }[];
};

const GREEN = rgb(0.18, 0.49, 0.2);
const RED = rgb(0.78, 0.16, 0.16);
const AMBER = rgb(0.9, 0.32, 0);
const INK = rgb(0.12, 0.16, 0.23);
const MUTED = rgb(0.4, 0.4, 0.4);
const LINE = rgb(0.87, 0.87, 0.87);
const HEAD_FILL = rgb(0.95, 0.96, 0.98);
const VERDICT_COLOR: Partial<Record<Verdict, ReturnType<typeof rgb>>> = { pass: GREEN, fail: RED, not_qualified: AMBER };

async function embedFont(document: PDFDocument, bold: boolean) {
  const candidates = process.platform === "win32"
    ? [bold ? "C:\\Windows\\Fonts\\arialbd.ttf" : "C:\\Windows\\Fonts\\arial.ttf"]
    : bold
      ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf"]
      : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"];
  for (const candidate of candidates) {
    try { return await document.embedFont(await readFile(/* turbopackIgnore: true */ candidate), { subset: true }); } catch { /* try the next */ }
  }
  return document.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
}

/** Keeps only what the font can draw: scripts it has no letters for (an answer spoken in Hindi) become "?" instead of failing the whole PDF. */
const characterSets = new WeakMap<PDFFont, Set<number>>();
function drawable(font: PDFFont, text: string) {
  let known = characterSets.get(font);
  if (!known) { known = new Set(font.getCharacterSet()); characterSets.set(font, known); }
  return Array.from(text.replace(/\r/g, "").replace(/\t/g, "  ")).map((char) => (char === "\n" || known.has(char.codePointAt(0)!) ? char : "?")).join("");
}

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(next, size) > width) { lines.push(current); current = word; } else current = next;
    }
    lines.push(current);
  }
  return lines;
}

/** One report per attempt: the same file whether HR opens it from the row or takes the lot as a ZIP. */
export async function createKaushalReportPdf(input: ReportInput): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const regular = await embedFont(document, false);
  const bold = await embedFont(document, true);
  const type = input.type as KaushalType;
  const title = KAUSHAL_NAME[type] ?? "Kaushal Assessment";
  const s = summarize({ finished: input.status === "SUBMITTED", partA: input.setAResult, evaluation: input.evaluation, evalStatus: input.evalStatus });
  document.setTitle(`${title} - ${input.candidateName}`);
  document.setAuthor("RDC Concrete (India) Limited");

  const [W, H] = [595.28, 841.89];
  const margin = 44;
  const width = W - margin * 2;
  let page: PDFPage = document.addPage([W, H]);
  let y = H - margin;
  const ensure = (need: number) => { if (y - need < margin) { page = document.addPage([W, H]); y = H - margin; } };
  const text = (value: string, x: number, at: number, size: number, font: PDFFont, color = INK) => page.drawText(drawable(font, value), { x, y: at, size, font, color });

  const heading = (value: string, color = GREEN) => {
    ensure(40);
    y -= 14;
    text(value, margin, y, 12.5, bold, color);
    y -= 8;
  };
  const para = (value: string, size = 10, color = INK, indent = 0) => {
    for (const line of wrap(regular, drawable(regular, value), size, width - indent)) {
      ensure(size + 4);
      y -= size + 3;
      text(line, margin + indent, y, size, regular, color);
    }
  };
  const bullets = (items: string[]) => items.forEach((item) => { para(`•  ${item}`, 10, INK, 8); y -= 2; });
  const table = (cols: number[], header: string[], rows: string[][], center: number[] = []) => {
    const draw = (cells: string[], fill: boolean, font: PDFFont) => {
      const wrapped = cells.map((cell, i) => wrap(font, drawable(font, cell), 9, cols[i] - 8));
      const height = Math.max(...wrapped.map((lines) => lines.length)) * 12 + 8;
      ensure(height);
      let x = margin;
      wrapped.forEach((lines, i) => {
        if (fill) page.drawRectangle({ x, y: y - height, width: cols[i], height, color: HEAD_FILL });
        page.drawRectangle({ x, y: y - height, width: cols[i], height, borderColor: LINE, borderWidth: 0.5 });
        lines.forEach((line, n) => {
          const lineWidth = font.widthOfTextAtSize(line, 9);
          text(line, center.includes(i) ? x + (cols[i] - lineWidth) / 2 : x + 4, y - 13 - n * 12, 9, font);
        });
        x += cols[i];
      });
      y -= height;
    };
    draw(header, true, bold);
    rows.forEach((row) => draw(row, false, regular));
  };

  // Header.
  try {
    const logo = await document.embedJpg(await readFile(/* turbopackIgnore: true */ path.join(process.cwd(), "public", "brand", "rdc-logo.jpeg")));
    const scaled = logo.scaleToFit(90, 42);
    page.drawImage(logo, { x: margin, y: y - scaled.height, width: scaled.width, height: scaled.height });
  } catch { /* the report stands without the logo */ }
  const left = margin + 100;
  text(title, left, y - 14, 16, bold, GREEN);
  text(`${input.candidateName}${input.qualification ? ` · ${input.qualification}` : ""}`, left, y - 30, 10, regular, MUTED);
  text(`${input.employeeCode ? `Employee code ${input.employeeCode} · ` : ""}${formatIst(input.takenAt)}`, left, y - 43, 10, regular, MUTED);
  const color = VERDICT_COLOR[s.verdict] ?? MUTED;
  const score = s.final !== null ? `${s.final}%` : "—";
  text(score, W - margin - bold.widthOfTextAtSize(score, 20), y - 16, 20, bold, color);
  const label = VERDICT_LABEL[s.verdict];
  text(label, W - margin - bold.widthOfTextAtSize(drawable(bold, label), 9), y - 32, 9, bold, color);
  y -= 56;
  page.drawLine({ start: { x: margin, y }, end: { x: W - margin, y }, thickness: 2.5, color: GREEN });

  // The two sets.
  heading("Result");
  const cell = (value: string | null) => value ?? "—";
  table(
    [width * 0.22, width * 0.2, width * 0.16, width * 0.14, width * 0.28],
    ["Set", "Marks", "Score", "Pass mark", "Result"],
    [
      ["Set A (MCQ, 40%)", s.setA ? `${s.setA.score} / ${s.setA.total}` : "—", s.setA ? `${s.setA.percent}%` : "—", `${SET_A.passPercent}%`, s.setA ? (s.setA.pass ? "Passed" : "Not passed") : "Not taken"],
      ["Set B (Subjective, 60%)", s.setB ? `${s.setB.points} / ${s.setB.max}` : "—", s.setB ? `${s.setB.percent}%` : "—", `${SET_B.passPercent}%`,
        s.setB ? (s.setB.pass ? "Passed" : "Not passed") : s.verdict === "not_qualified" ? "Not eligible" : "Not scored"],
      ["Final (weighted)", "", cell(s.final !== null ? `${s.final}%` : null), "", VERDICT_LABEL[s.verdict]],
    ],
    [1, 2, 3],
  );
  if (s.verdict === "not_qualified") {
    y -= 6;
    para(`Set A is below the ${SET_A.passPercent}% pass mark, so Set B was not offered. HR can allow a retest.`, 10, AMBER);
  }
  y -= 4;
  para(`PASS needs at least ${SET_A.passPercent}% in Set A and ${SET_B.passPercent}% in Set B. Final = 40% × Set A + 60% × Set B.`, 8.5, MUTED);

  const evaluation = input.evaluation;
  if (evaluation) {
    if (evaluation.summary) { heading("Summary"); para(evaluation.summary); }
    if (evaluation.strengths?.length) { heading("Strengths"); bullets(evaluation.strengths); }
    if (evaluation.improvements?.length) { heading("Areas for Improvement", AMBER); bullets(evaluation.improvements); }
    heading("Set B: Subjective Questions");
    table([width * 0.05, width * 0.38, width * 0.1, width * 0.47], ["#", "Question", "Score", "Why"],
      evaluation.questions.map((q, i) => [String(i + 1), q.question, `${q.score}/5`, q.feedback]), [0, 2]);
  }

  if (input.setAResult?.questions?.length) {
    heading("Set A: MCQ Answers");
    table([width * 0.05, width * 0.65, width * 0.1, width * 0.1, width * 0.1], ["#", "Question", "Chosen", "Correct", ""],
      input.setAResult.questions.map((q, i) => [String(i + 1), q.question, q.selected || "—", q.correct, q.isCorrect ? "Right" : "Wrong"]), [0, 2, 3, 4]);
  }

  const given = evaluation?.questions ?? input.answers;
  if (given.length) {
    heading("Appendix: Set B Answers as Given", MUTED);
    given.forEach((q, i) => {
      ensure(40);
      para(`Q${i + 1}. ${q.question}`, 9.5);
      para(q.answer || "(no answer)", 9.5, MUTED, 10);
      y -= 6;
    });
  }

  return document.save();
}
