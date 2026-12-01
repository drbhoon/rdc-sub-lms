"use client";

import { useRef, useState } from "react";

/** A link in a box with a Copy button, for sending to colleagues. */
export function CopyLink({ href }: { href: string }) {
  const box = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  async function copy() {
    box.current?.select();
    try { await navigator.clipboard.writeText(href); } catch { document.execCommand("copy"); }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return <div className="inline-form">
    <input ref={box} readOnly value={href} aria-label="Link to Reels" onFocus={(event) => event.currentTarget.select()} style={{ flex: 1, minWidth: 0 }} />
    <button type="button" className="secondary" onClick={() => void copy()}>{copied ? "Copied" : "Copy link"}</button>
  </div>;
}
