import { readFile } from "node:fs/promises";
import { StandardFonts, type PDFDocument, type PDFFont } from "pdf-lib";

/** A real TrueType font (Arial on a Windows machine, DejaVu or Liberation in the container), or the built-in one when none is found. */
export async function embedFont(document: PDFDocument, bold: boolean) {
  const candidates = process.platform === "win32"
    ? [bold ? "C:\Windows\Fonts\arialbd.ttf" : "C:\Windows\Fonts\arial.ttf"]
    : bold
      ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf"]
      : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"];
  for (const candidate of candidates) {
    try { return await document.embedFont(await readFile(/* turbopackIgnore: true */ candidate), { subset: true }); } catch { /* try the next */ }
  }
  return document.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
}

/** Keeps only what the font can draw: scripts it has no letters for (an answer written in Hindi) become "?" instead of failing the whole PDF. */
const characterSets = new WeakMap<PDFFont, Set<number>>();
export function drawable(font: PDFFont, text: string) {
  let known = characterSets.get(font);
  if (!known) { known = new Set(font.getCharacterSet()); characterSets.set(font, known); }
  return Array.from(String(text ?? "").replace(/\r/g, "").replace(/\t/g, "  ")).map((char) => (char === "\n" || known.has(char.codePointAt(0)!) ? char : "?")).join("");
}

export function wrap(font: PDFFont, text: string, size: number, width: number) {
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
