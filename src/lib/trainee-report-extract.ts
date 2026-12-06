/**
 * Plain text of an uploaded report, for the copy/repeat check.
 *
 * Digital PDFs and Word files are read directly. Scanned PDFs and photos carry no text, so they are transcribed by the AI:
 * without that, a trainee could dodge the check simply by printing and scanning a copied report.
 */
import mammoth from "mammoth";
import { transcribe } from "./trainee-report-ai";

/** A PDF with less readable text than this is treated as scanned. */
const MIN_DIGITAL_WORDS = 40;
const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export async function extractText({ fileData, mime }: { fileData: Uint8Array | Buffer; mime: string }): Promise<{ text: string; source: "digital" | "ocr" }> {
  const buffer = Buffer.from(fileData);
  if (mime === "text/plain") return { text: buffer.toString("utf8"), source: "digital" };

  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const { value } = await mammoth.extractRawText({ buffer });
    return { text: value || "", source: "digital" };
  }

  if (mime === "application/pdf") {
    let text = "";
    try {
      // Loaded on first use: pdf-parse can pull in a native canvas binary, and if that ever failed to load it should
      // cost the PDF text read (the AI transcribes instead), not the whole server.
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      try { text = (await parser.getText()).text || ""; } finally { await parser.destroy().catch(() => {}); }
    } catch (error) {
      console.error("[trainee-report] PDF text read failed, falling back to AI transcription:", error);
      text = "";
    }
    if (wordCount(text) >= MIN_DIGITAL_WORDS) return { text, source: "digital" };
  }

  // A scanned PDF or a photo.
  return { text: await transcribe({ fileData: buffer, mime }), source: "ocr" };
}
