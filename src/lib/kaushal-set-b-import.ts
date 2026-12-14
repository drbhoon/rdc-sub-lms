import { getField, type ImportRow } from "./tabular-import";
import { SET_B } from "./kaushal-rules";

export type SetBImportQuestion = { order: number; text: string; group: number | null };

export const SET_B_MAX_UPLOAD = 300;
const MAX_QUESTION_CHARACTERS = 3000;

/**
 * An uploaded Set B bank: a column "Question" (required), "Sr. No." (optional, sets the order) and "Group" (optional,
 * 1 or 2; Batching uses it to deal 7 + 3). Every attempt is dealt ten, so a bank needs at least ten questions.
 * Throws a message HR can act on.
 */
export function parseSetBRows(rows: ImportRow[]): SetBImportQuestion[] {
  if (!rows.length) throw new Error("The question file is empty.");
  if (rows.length > SET_B_MAX_UPLOAD) throw new Error(`A Set B bank is limited to ${SET_B_MAX_UPLOAD} questions.`);

  const problems: string[] = [];
  const out: SetBImportQuestion[] = [];
  rows.forEach((row, index) => {
    const text = getField(row, ["Question", "Questions", "Question Text", "question_text"]);
    const orderText = getField(row, ["Sr. No.", "Sr No", "Order", "No"]);
    const groupText = getField(row, ["Group", "Set", "Section"]);
    if (!text) { problems.push(`Row ${index + 2} has no question.`); return; }
    if (text.length > MAX_QUESTION_CHARACTERS) { problems.push(`Row ${index + 2} is longer than ${MAX_QUESTION_CHARACTERS} characters.`); return; }
    let group: number | null = null;
    if (groupText) {
      group = Number.parseInt(groupText, 10);
      if (group !== 1 && group !== 2) { problems.push(`Row ${index + 2}: Group must be 1 or 2, or left empty.`); return; }
    }
    const order = Number.parseInt(orderText, 10);
    out.push({ order: Number.isFinite(order) ? order : index + 1, text, group });
  });
  if (problems.length) throw new Error(problems.slice(0, 5).join(" "));
  if (out.length < SET_B.questions) throw new Error(`A Set B bank needs at least ${SET_B.questions} questions (each attempt is dealt ${SET_B.questions}); this file has ${out.length}.`);
  return out.sort((a, b) => a.order - b.order).map((question, index) => ({ ...question, order: index + 1 }));
}
