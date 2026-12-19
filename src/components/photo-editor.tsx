"use client";

import { useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base-path";

/**
 * Picks, crops and saves the person's photo (copied from Rewards, 2026-12-18).
 * The browser crops the picture to a square; the server draws it again as a
 * 320x320 WebP. The first save locks it: after that only an administrator can
 * allow a change.
 *
 * "Take a photo": a phone opens its own camera app (the `capture` attribute).
 * A computer ignores that attribute and would only show a file picker, so
 * there the page opens the camera itself (getUserMedia) and takes the frame.
 */
const SIZE = 320;
const PHONE = /Android|iPhone|iPad|iPod|Mobile/i;

type Picture = CanvasImageSource & { width: number; height: number };

export function PhotoEditor({ existing, stamp }: { existing: boolean; stamp: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null);

  function stopCamera() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setLive(false);
  }
  // The camera light goes off when the person leaves the page.
  useEffect(() => () => stream.current?.getTracks().forEach((track) => track.stop()), []);
  // The preview element only exists once `live` is set, so the stream is attached after that render.
  useEffect(() => {
    if (live && video.current && stream.current) video.current.srcObject = stream.current;
  }, [live]);

  async function takePhoto() {
    setError("");
    // A phone: its own camera app does it better than a web page can.
    if (PHONE.test(navigator.userAgent) || !navigator.mediaDevices?.getUserMedia) return camera.current?.click();
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
      setLive(true);
    } catch (failure) {
      const name = (failure as DOMException).name;
      setError(name === "NotAllowedError" || name === "SecurityError"
        ? "The camera is blocked. Click the camera or lock icon beside the address, allow the camera for this site, then try again. Or choose a photo from your computer."
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "No camera was found on this computer. Choose a photo from your computer instead."
          : "The camera could not be started (is another program using it?). Choose a photo from your computer instead.");
    }
  }

  async function capture() {
    const element = video.current;
    if (!element || !element.videoWidth) return;
    const frame = document.createElement("canvas");
    frame.width = element.videoWidth;
    frame.height = element.videoHeight;
    frame.getContext("2d")!.drawImage(element, 0, 0);
    stopCamera();
    setZoom(1); setX(0); setY(0);
    setPicture(await createImageBitmap(frame));
  }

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
      <button type="button" disabled={live} onClick={() => void takePhoto()}>Take a photo</button>
      <input ref={camera} className="photo-hidden" type="file" accept="image/*" capture="user" tabIndex={-1} aria-hidden="true" onChange={(event) => void choose(event.target.files?.[0])} />
      <label className="button secondary">Choose a photo
        <input type="file" accept="image/jpeg,image/png,image/webp,image/*" onChange={(event) => void choose(event.target.files?.[0])} />
      </label>
    </div>
    {live && <div className="photo-live">
      <video ref={video} autoPlay playsInline muted aria-label="Camera preview" />
      <div className="button-row">
        <button type="button" onClick={() => void capture()}>Capture</button>
        <button type="button" className="secondary" onClick={stopCamera}>Cancel</button>
      </div>
    </div>}
    <canvas ref={canvas} width={SIZE} height={SIZE} aria-label="Photo preview" hidden={live} />
    {picture && <div className="photo-fit">
      <label>Zoom<input type="range" min={1} max={3} step={0.02} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /></label>
      <label>Left and right<input type="range" min={-100} max={100} value={x} onChange={(event) => setX(Number(event.target.value))} /></label>
      <label>Up and down<input type="range" min={-100} max={100} value={y} onChange={(event) => setY(Number(event.target.value))} /></label>
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="button-row"><button type="submit" disabled={!picture || busy || live}>{busy ? "Saving…" : "Save photo"}</button></div>
  </form>;
}
