"use client";

import { useState, useTransition } from "react";
import { offerSupervisors, scheduleSittings } from "@/actions/kaushal-sittings";
import type { ScheduleLearner } from "@/lib/kaushal-scheduling";
import type { SupervisorCandidate } from "@/lib/kaushal-supervision";

/**
 * Tick learners, set the time, draw three managers, choose one. What is sent is built from this component's own
 * state: React resets a form after its action, which would untick everything while the screen still showed it chosen.
 */
export function KaushalScheduler({ courseId, learners }: { courseId: string; learners: ScheduleLearner[] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [venue, setVenue] = useState("");
  const [choices, setChoices] = useState<SupervisorCandidate[]>([]);
  const [chosen, setChosen] = useState("");
  const [message, setMessage] = useState("");
  const [busy, startBusy] = useTransition();
  const ready = learners.filter((l) => l.ready);
  const selected = ready.filter((l) => picked.has(l.enrollmentId)).map((l) => l.enrollmentId);

  function toggle(id: string) {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    // The managers offered were drawn for the learners ticked then.
    setChoices([]);
    setChosen("");
  }

  function draw() {
    setMessage("");
    startBusy(async () => {
      const result = await offerSupervisors(courseId, selected);
      setChoices(result.choices ?? []);
      setChosen("");
      setMessage(result.message ?? "");
    });
  }

  function save() {
    setMessage("");
    startBusy(async () => {
      const result = await scheduleSittings({ courseId, enrollmentIds: selected, supervisorId: chosen, opensAt, closesAt, venue, offered: choices.map((c) => c.id) });
      setMessage(result.message ?? "");
      if (result.ok) { setPicked(new Set()); setChoices([]); setChosen(""); }
    });
  }

  return <>
    <h3>1. Learners</h3>
    <div className="table-wrap"><table>
      <thead><tr><th>Select</th><th>Learner</th><th>Location</th><th>Where they stand</th></tr></thead>
      <tbody>
        {learners.map((l) => <tr key={l.enrollmentId}>
          <td><input type="checkbox" aria-label={`Select ${l.name}`} disabled={!l.ready} checked={picked.has(l.enrollmentId)} onChange={() => toggle(l.enrollmentId)} /></td>
          <td><strong>{l.name}</strong><br /><span className="muted">{l.code}</span></td>
          <td>{l.location ?? <span className="muted">Not on record</span>}</td>
          <td className={l.ready ? undefined : "muted"}>{l.note}</td>
        </tr>)}
        {!learners.length && <tr><td colSpan={4} className="muted">No learners match.</td></tr>}
      </tbody>
    </table></div>
    <p className="muted">{ready.length} can be scheduled. {selected.length} selected.</p>

    <h3>2. When and where (India time)</h3>
    <div className="form-row">
      <label>Starts<input type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} /></label>
      <label>Ends<input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} /></label>
      <label>Venue (optional)<input type="text" value={venue} maxLength={200} onChange={(e) => setVenue(e.target.value)} /></label>
    </div>

    <h3>3. Supervising manager</h3>
    <p className="muted">Three managers are drawn at random from all current employees, at locations none of the selected learners is at. Choose one.</p>
    <p className="button-row"><button type="button" className="secondary" disabled={busy || !selected.length} onClick={draw}>{choices.length ? "Draw three others" : "Offer three managers"}</button></p>
    {choices.length > 0 && <div role="radiogroup" aria-label="Supervising manager">
      {choices.map((c) => <label key={c.id} className="check-row">
        <input type="radio" name="supervisor" value={c.id} checked={chosen === c.id} onChange={() => setChosen(c.id)} />
        <span><strong>{c.name}</strong>, {c.designation}, {c.location}</span>
      </label>)}
    </div>}
    <p className="button-row"><button type="button" disabled={busy || !selected.length || !chosen || !opensAt || !closesAt} onClick={save}>{busy ? "Working..." : "Schedule and e-mail"}</button></p>
    {message && <p className="message" role="status">{message}</p>}
  </>;
}
