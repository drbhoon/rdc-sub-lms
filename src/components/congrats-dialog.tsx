"use client";

import Link from "next/link";
import { PartyPopper } from "lucide-react";
import { useState, useTransition } from "react";
import { dismissCongrats } from "@/actions/gamification";

/** "Congratulations!" once for new points, a new badge or a new level. Closing it remembers that it was seen. */
export function CongratsDialog({ title, lines }: { title: string; lines: string[] }) {
  const [open, setOpen] = useState(true);
  const [, startTransition] = useTransition();
  if (!open) return null;
  function close() {
    setOpen(false);
    startTransition(() => { void dismissCongrats(); });
  }
  return <div className="congrats-backdrop" role="presentation" onClick={close}>
    <div className="congrats" role="dialog" aria-modal="true" aria-labelledby="congrats-title" onClick={(event) => event.stopPropagation()}>
      <PartyPopper size={40} aria-hidden="true" />
      <h2 id="congrats-title">{title}</h2>
      <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>
      <div className="congrats-actions">
        <Link className="button secondary" href="/learn/achievements" onClick={close}>See my badges</Link>
        <button type="button" onClick={close} autoFocus>Great!</button>
      </div>
    </div>
  </div>;
}
