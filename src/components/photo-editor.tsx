"use client";

import { useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";

/**
 * Picks, crops and saves the person's photo (copied from Rewards, 2026-12-18).
 * The browser crops the picture to a square; the server draws it again as a
 * 320x320 WebP. The first save locks it: after that only an administrator can
 * allow a change.
 */
const SIZE = 320;

type Picture = CanvasImageSource & { width: number; height: number };

export function PhotoEditor({ existing, stamp }: { existing: boolean; stamp: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Start from the photo already saved, when an administrator has opened it for a change.
  useEffect(() => {
    if (!existing) return;
    const current = new Image();
    current.onload = () => setPicture((now) => now ?? current);
    current.src = withBase(`/api/photo?v=${stamp}`);
  }, [existing, stamp]);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, SIZE, SIZE);
    if (!picture) return;
    const scale = (SIZE / Math.min(picture.width, picture.height)) * zoom;
    const width = picture.width * scale;
    const height = picture.height * scale;
    context.drawImage(picture, (SIZE - width) / 2 + ((width - SIZE) / 2) * (x / 100), (SIZE - height) / 2 + ((height - SIZE) / 2) * (y / 100), width, height);
  }, [picture, zoom, x, y]);

  async function choose(file: File | undefined) {
    setError("");
    if (!file) return;
    if (file.size > 20_000_000) return setError("Choose a photo under 20 MB.");
    try {
      const bitmap = await createImageBitmap(file);
      setZoom(1); setX(0); setY(0);
      setPicture(bitmap);
    } catch {
      setError("That file could not be read as a photo. Choose a JPEG or PNG.");
    }
  }

  async function save() {
    if (!picture || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(withBase("/api/photo"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ image: canvas.current!.toDataURL("image/jpeg", 0.9) }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "The photo could not be saved just now. Please try again.");
      }
      // A full load, so every page sees the new photo and the gate lets them in.
      window.location.href = withBase("/dashboard");
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return <form className="photo-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className="photo-pick">
      {/* The camera button shows on a phone or tablet only (globals.css); a computer chooses a file. */}
      <label className="button phone-only">Take a photo<input type="file" accept="image/*" capture="user" onChange={(event) => void choose(event.target.files?.[0])} /></label>
      <label className="button secondary">Choose a photo
        <input type="file" accept="image/jpeg,image/png,image/webp,image/*" onChange={(event) => void choose(event.target.files?.[0])} />
      </label>
    </div>
    <canvas ref={canvas} width={SIZE} height={SIZE} aria-label="Photo preview" />
    {picture && <div className="photo-fit">
      <label>Zoom<input type="range" min={1} max={3} step={0.02} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /></label>
      <label>Left and right<input type="range" min={-100} max={100} value={x} onChange={(event) => setX(Number(event.target.value))} /></label>
      <label>Up and down<input type="range" min={-100} max={100} value={y} onChange={(event) => setY(Number(event.target.value))} /></label>
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="button-row"><button type="submit" disabled={!picture || busy}>{busy ? "Saving…" : "Save photo"}</button></div>
  </form>;
}
