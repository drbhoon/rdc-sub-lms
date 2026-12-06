/**
 * The AI evaluation report, as HTML (shown on screen) and as a PDF (downloaded by the supervisor, attached to the
 * trainee's results e-mail).
 *
 * Both are drawn from the stored scores, so the screen, the PDF and the Excel summary can never disagree. The layout
 * follows the report the Operations and Sales evaluators have always produced: score top right, executive summary,
 * strengths and gaps, the six criteria, then the roadmap.
 *
 * Red flags are deliberately absent. They are for HR and the supervisor, and this report is what the trainee receives.
 */
import fontkit from "@pdf-lib/fontkit";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { drawable, embedFont, wrap } from "./pdf-text";
import type { ReportEvaluation } from "./trainee-report-ai";
import { MAX_POINTS, RATING_LABEL, TRACK_TITLE, isTrack } from "./trainee-report-rules";

/** What the report needs of one trainee's row. */
export type ReportSubject = {
  traineeName: string;
  traineeCode: string;
  traineeLocation: string | null;
  supervisorName: string;
  hrSpocName: string | null;
  aiResult: unknown;
  supervisorRating: number | null;
  supervisorComments: string | null;
};
export type ReportCycleInfo = { track: string; periodLabel: string };

export function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const titleOf = (cycle: ReportCycleInfo) => (isTrack(cycle.track) ? TRACK_TITLE[cycle.track] : "Trainee Report Assessment");
const subtitle = (a: ReportSubject, cycle: ReportCycleInfo) => [`${a.traineeName} (${a.traineeCode})`, a.traineeLocation, cycle.periodLabel].filter(Boolean).join(" · ");
const contacts = (a: ReportSubject) => [a.supervisorName && `Supervisor: ${a.supervisorName}`, a.hrSpocName && `HR SPOC: ${a.hrSpocName}`].filter(Boolean).join(" · ");

export function reportHtml(a: ReportSubject, cycle: ReportCycleInfo, { withSupervisor = false } = {}): string {
  const r = a.aiResult as ReportEvaluation | null;
  if (!r) return "<p>No evaluation yet.</p>";
  const li = (items: string[]) => items.map((x) => `<li>${escapeHtml(x)}</li>`).join("");
  const rows = r.criteria.map((c) => `
        <tr>
            <td style="padding: 10px; border: 1px solid #ddd;">${escapeHtml(c.name)}</td>
            <td style="padding: 10px; border: 1px solid #ddd; text-align: center; font-weight: bold;">${c.score}/5</td>
            <td style="padding: 10px; border: 1px solid #ddd;">${escapeHtml(c.insight)}</td>
        </tr>`).join("");
  const supervisor = withSupervisor && a.supervisorRating ? `
<div style="border: 2px solid #1565C0; padding: 15px; border-radius: 8px; margin-top: 20px;">
    <h3 style="margin-top: 0; color: #1565C0;">Supervisor's Assessment</h3>
    <p style="margin: 4px 0;"><strong>${escapeHtml(a.supervisorName)}</strong> rated this report
    <strong>${a.supervisorRating}/5 (${RATING_LABEL[a.supervisorRating] || ""})</strong>.</p>
    ${a.supervisorComments ? `<p style="line-height: 1.6; white-space: pre-wrap; margin-bottom: 0;">${escapeHtml(a.supervisorComments)}</p>` : ""}
</div>` : "";

  return `<div style="font-family: sans-serif; border: 1px solid #e0e0e0; padding: 25px; border-radius: 8px; background: #fff; color: #1e293b;">
<div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #2E7D32; padding-bottom: 15px; gap: 16px;">
    <div>
        <h1 style="margin: 0; color: #2E7D32; font-size: 22px;">${escapeHtml(titleOf(cycle))}</h1>
        <p style="margin: 5px 0; color: #666;">Trainee: <strong>${escapeHtml(subtitle(a, cycle))}</strong></p>
        ${contacts(a) ? `<p style="margin: 0; color: #666; font-size: 13px;">${escapeHtml(contacts(a))}</p>` : ""}
    </div>
    <div style="text-align: right; white-space: nowrap;">
        <div style="font-size: 24px; font-weight: bold; color: #F57C00;">${r.percent}%</div>
        <div style="font-size: 12px; text-transform: uppercase; color: #F57C00;">${r.points}/${MAX_POINTS} pts</div>
    </div>
</div>
<h3 style="color: #2E7D32;">Executive Summary</h3>
<p style="line-height: 1.6;">${escapeHtml(r.executive_summary)}</p>
<div style="display: flex; gap: 20px; margin: 20px 0; flex-wrap: wrap;">
    <div style="flex: 1; min-width: 220px; background: #E8F5E9; padding: 15px; border-radius: 5px;">
        <strong style="color: #2E7D32;">✓ Core Strengths</strong>
        <ul style="padding-left: 20px; font-size: 14px; margin-bottom: 0;">${li(r.strengths)}</ul>
    </div>
    <div style="flex: 1; min-width: 220px; background: #FFF3E0; padding: 15px; border-radius: 5px;">
        <strong style="color: #E65100;">⚠ Priority Gaps</strong>
        <ul style="padding-left: 20px; font-size: 14px; margin-bottom: 0;">${li(r.gaps)}</ul>
    </div>
</div>
<h3 style="color: #2E7D32;">Performance Breakdown</h3>
<table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;">
    <thead>
        <tr style="background-color: #f5f5f5;">
            <th style="padding: 10px; border: 1px solid #ddd; text-align: left;">Area</th>
            <th style="padding: 10px; border: 1px solid #ddd; text-align: center;">Rating (0-5)</th>
            <th style="padding: 10px; border: 1px solid #ddd; text-align: left;">Evaluator Insight</th>
        </tr>
    </thead>
    <tbody>${rows}</tbody>
</table>
<div style="border: 2px dashed #2E7D32; padding: 15px; border-radius: 8px;">
    <h3 style="margin-top: 0; color: #2E7D32;">Post-Assessment Roadmap / Suggestions</h3>
    <ol style="line-height: 1.8; margin-bottom: 0;">${li(r.roadmap)}</ol>
</div>${supervisor}
</div>`;
}

// ── PDF ─────────────────────────────────────────────────────────────────────

const GREEN = rgb(0.18, 0.49, 0.2);
const ORANGE = rgb(0.96, 0.49, 0);
const DEEP_ORANGE = rgb(0.9, 0.32, 0);
const BLUE = rgb(0.08, 0.4, 0.75);
const INK = rgb(0.12, 0.16, 0.23);
const MUTED = rgb(0.4, 0.4, 0.4);
const LINE = rgb(0.87, 0.87, 0.87);
const HEAD_FILL = rgb(0.96, 0.96, 0.96);

export async function reportPdf(a: ReportSubject, cycle: ReportCycleInfo, { withSupervisor = false } = {}): Promise<Uint8Array> {
  const r = a.aiResult as ReportEvaluation;
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const regular = await embedFont(document, false);
  const bold = await embedFont(document, true);
  document.setTitle(`${titleOf(cycle)} - ${a.traineeName}`);
  document.setAuthor("RDC Concrete (India) Limited");

  const [W, H] = [595.28, 841.89];
  const margin = 48;
  const width = W - margin * 2;
  let page: PDFPage = document.addPage([W, H]);
  let y = H - margin;
  const ensure = (need: number) => { if (y - need < margin) { page = document.addPage([W, H]); y = H - margin; } };
  const draw = (value: string, x: number, at: number, size: number, font: PDFFont, color = INK) => page.drawText(drawable(font, value), { x, y: at, size, font, color });
  const heading = (value: string, color = GREEN) => { ensure(44); y -= 16; draw(value, margin, y, 13, bold, color); y -= 6; };
  const para = (value: string, size = 10.5, color = INK, indent = 0) => {
    for (const line of wrap(regular, drawable(regular, value), size, width - indent)) { ensure(size + 5); y -= size + 3.5; draw(line, margin + indent, y, size, regular, color); }
  };
  const bullets = (items: string[], numbered = false) => items.forEach((item, i) => { para(`${numbered ? `${i + 1}.` : "•"}  ${item}`, 10.5, INK, 8); y -= 3; });

  // Header: logo, title, score.
  let logoWidth = 0;
  try {
    const logo = await document.embedJpg(await readFile(/* turbopackIgnore: true */ path.join(process.cwd(), "public", "brand", "rdc-logo.jpeg")));
    const scaled = logo.scaleToFit(96, 44);
    page.drawImage(logo, { x: margin, y: y - scaled.height, width: scaled.width, height: scaled.height });
    logoWidth = 108;
  } catch { /* the report stands without the logo */ }
  const left = margin + logoWidth;
  const textWidth = width - logoWidth - 110;
  const titleLines = wrap(bold, drawable(bold, titleOf(cycle)), 16, textWidth);
  let ty = y - 14;
  titleLines.forEach((line) => { draw(line, left, ty, 16, bold, GREEN); ty -= 18; });
  wrap(regular, drawable(regular, subtitle(a, cycle)), 10, textWidth).forEach((line) => { draw(line, left, ty, 10, regular, MUTED); ty -= 13; });
  if (contacts(a)) wrap(regular, drawable(regular, contacts(a)), 9, textWidth).forEach((line) => { draw(line, left, ty, 9, regular, MUTED); ty -= 12; });
  const percent = `${r.percent}%`;
  draw(percent, W - margin - bold.widthOfTextAtSize(percent, 22), y - 20, 22, bold, ORANGE);
  const points = `${r.points}/${MAX_POINTS} PTS`;
  draw(points, W - margin - regular.widthOfTextAtSize(points, 9), y - 34, 9, regular, ORANGE);
  y = Math.min(ty, y - 52) - 4;
  page.drawLine({ start: { x: margin, y }, end: { x: W - margin, y }, thickness: 2.5, color: GREEN });

  heading("Executive Summary");
  para(r.executive_summary);
  heading("Core Strengths");
  bullets(r.strengths);
  heading("Priority Gaps", DEEP_ORANGE);
  bullets(r.gaps);

  heading("Performance Breakdown");
  const cols = [width * 0.3, width * 0.12, width * 0.58];
  const row = (cells: string[], font: PDFFont, fill = false) => {
    const wrapped = cells.map((cell, i) => wrap(font, drawable(font, cell), 9.5, cols[i] - 10));
    const height = Math.max(...wrapped.map((lines) => lines.length)) * 12.5 + 10;
    ensure(height);
    let x = margin;
    wrapped.forEach((lines, i) => {
      if (fill) page.drawRectangle({ x, y: y - height, width: cols[i], height, color: HEAD_FILL });
      page.drawRectangle({ x, y: y - height, width: cols[i], height, borderColor: LINE, borderWidth: 0.5 });
      lines.forEach((line, n) => {
        const lineWidth = (i === 1 ? bold : font).widthOfTextAtSize(drawable(font, line), 9.5);
        draw(line, i === 1 ? x + (cols[i] - lineWidth) / 2 : x + 5, y - 14 - n * 12.5, 9.5, i === 1 ? bold : font);
      });
      x += cols[i];
    });
    y -= height;
  };
  row(["Area", "Rating", "Evaluator Insight"], bold, true);
  r.criteria.forEach((c) => row([c.name, `${c.score}/5`, c.insight], regular));

  heading("Post-Assessment Roadmap / Suggestions");
  bullets(r.roadmap, true);

  if (withSupervisor && a.supervisorRating) {
    heading("Supervisor's Assessment", BLUE);
    para(`${a.supervisorName} rated this report ${a.supervisorRating}/5 (${RATING_LABEL[a.supervisorRating] || ""}).`);
    if (a.supervisorComments) { y -= 4; para(a.supervisorComments); }
  }
  return document.save();
}
