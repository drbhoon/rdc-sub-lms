import type { FunctionEnrolment } from "@/lib/kaushal-plan";
import { FUNCTION_NAME, type Colour, type KaushalFunction } from "@/lib/kaushal-scheme";
import type { FunctionState } from "@/lib/kaushal-standing";

/** What a person's enrolment on one Kaushal course stands at, in a word or two; null when not enrolled. */
export function enrolmentNote(enrolment: FunctionEnrolment | undefined): string | null {
  if (!enrolment) return null;
  if (enrolment.inProgress) return "in test";
  if (enrolment.scoring) return "being scored";
  if (enrolment.attemptsUsed) return `enrolled, ${enrolment.attemptsUsed} tr${enrolment.attemptsUsed === 1 ? "y" : "ies"}`;
  return "enrolled";
}

/** One function's colour (G, Y, R) and, under it, whether they are enrolled on that course. */
export function KaushalCell({ fn, state, enrolment }: { fn: KaushalFunction; state: FunctionState; enrolment?: FunctionEnrolment }) {
  const colour: Colour = state.colour;
  const from = state.source === "TEST" ? `test ${state.percent}%` : state.source === "FILE" ? "status file" : "not taken";
  const note = colour === "GREEN" ? null : enrolmentNote(enrolment);
  return <>
    <span className={`k-chip k-${colour.toLowerCase()}`} title={`${FUNCTION_NAME[fn]}: ${colour.toLowerCase()} (${from})`}>{colour[0]}</span>
    {note && <><br /><span className="k-enrolled">{note}</span></>}
  </>;
}
