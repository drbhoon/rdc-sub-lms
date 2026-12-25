"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";
import { HeldSeconds, TEST_SUBMITTED } from "@/components/test-start";

/**
 * The phone side of proctoring is the proctor service's own script (rdc-proctor/static/proctor.js), loaded
 * from the service so the campus test and LMS run exactly the same code. These wrappers only load it and
 * hand it what LMS knows.
 */

type RefImages = { straight: string; turn_a: string; turn_b: string };
type Controller = { finish(): Promise<void>; stop(): void };
type ProctorApi = {
  captureReference(opts: { onDone(images: RefImages): Promise<string | undefined>; onCancel?(): void }): { stop(): void };
  start(opts: { base: string; sessionId: string; token: string; onAllowed(): void; onEnded(message: string): void; onError?(message: string): void; onElsewhere?(): void }): Controller;
};

declare global {
  interface Window { RDCProctor?: ProctorApi }
}

const loading = new Map<string, Promise<ProctorApi>>();

function loadProctor(base: string): Promise<ProctorApi> {
  const src = `${base.replace(/\/$/, "")}/static/proctor.js`;
  if (window.RDCProctor) return Promise.resolve(window.RDCProctor);
  let promise = loading.get(src);
  if (!promise) {
    promise = new Promise<ProctorApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => (window.RDCProctor ? resolve(window.RDCProctor) : reject(new Error("proctor script did not start")));
      script.onerror = () => { loading.delete(src); script.remove(); reject(new Error("proctor script could not be loaded")); };
      document.head.appendChild(script);
    });
    loading.set(src, promise);
  }
  return promise;
}

/** "Take my test photo": the live capture, then LMS's own route hands the pictures to the proctor service. */
export function TestPhotoButton({ base, label }: { base: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const capture = useRef<{ stop(): void } | null>(null);
  const gone = useRef(false);

  // Leaving the page with the camera open (the browser's Back button) must turn it off.
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; capture.current?.stop(); capture.current = null; };
  }, []);

  async function open() {
    setMessage("");
    setBusy(true);
    try {
      const api = await loadProctor(base);
      if (gone.current) return;
      capture.current = api.captureReference({
        onDone: async (images) => {
          const response = await fetch(withBase("/api/proctor/reference"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(images),
          });
          const data = await response.json().catch(() => ({})) as { message?: string };
          if (!response.ok) return data.message ?? "Could not save the photo. Please try again.";
          setBusy(false);
          setMessage(data.message ?? "Saved.");
          router.refresh();
          return undefined;
        },
        onCancel: () => setBusy(false),
      });
    } catch (error) {
      setBusy(false);
      setMessage(`The camera page could not be opened (${error instanceof Error ? error.message : "error"}). Please reload and try again.`);
    }
  }

  return <div>
    <button type="button" onClick={open} disabled={busy}>{busy ? "Camera open…" : label}</button>
    {message && <p className="muted" role="status">{message}</p>}
  </div>;
}

/**
 * A proctored test: consent and the start selfie first, then the test with the camera watching. The test itself
 * (children) is not shown until the proctor allows the start.
 *
 * Watch mode (the first runs): if proctoring cannot start at all on this phone, the test goes ahead and the
 * failure is shown; nothing in watch mode keeps someone from their test.
 */
export function ProctoredTest({ base, sessionId, token, watchOnly, children }: {
  base: string; sessionId: string; token: string; watchOnly: boolean; children: ReactNode;
}) {
  const router = useRouter();
  const [state, setState] = useState<"starting" | "allowed" | "ended" | "failed" | "blocked" | "elsewhere">("starting");
  const [message, setMessage] = useState("");
  const controller = useRef<Controller | null>(null);
  const [held, setHeld] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const openedAt = Date.now();
    // The test is shown from here on, watched or not: tell its clock how long it was kept waiting.
    const show = (next: "allowed" | "failed") => { setHeld(Math.round((Date.now() - openedAt) / 1000)); setState(next); };
    const failed = (text: string) => { setMessage(text); if (watchOnly) show("failed"); else setState("blocked"); };
    // Started a tick later, so React's development double-mount does not open two consent screens.
    const timer = window.setTimeout(() => {
      loadProctor(base).then((api) => {
        if (cancelled) return;
        controller.current = api.start({
          base, sessionId, token,
          onAllowed: () => show("allowed"),
          // The page is asked for again so that LMS records the stop at once, not only when they come back.
          onEnded: (text) => { setMessage(text); setState("ended"); router.refresh(); },
          onError: failed,
          // Taken off this page, not just covered: its clock would otherwise run out and submit older answers.
          onElsewhere: () => setState("elsewhere"),
        });
      }, (error: Error) => {
        if (cancelled) return;
        failed(`Proctoring could not start: ${error.message}.`);
      });
    }, 0);
    const submitted = () => { void controller.current?.finish(); };
    window.addEventListener(TEST_SUBMITTED, submitted);
    return () => { cancelled = true; window.clearTimeout(timer); window.removeEventListener(TEST_SUBMITTED, submitted); controller.current?.stop(); controller.current = null; };
  }, [base, sessionId, token, watchOnly, router]);

  if (state === "ended") {
    return <div className="card"><h2>Test stopped</h2><p className="message error-box" role="alert"><strong>{message}</strong></p></div>;
  }
  if (state === "blocked") {
    return <div className="card"><h2>The camera check could not start</h2><p>{message} This test cannot be taken without it. Check your network and load this page again.</p>
      <button type="button" onClick={() => window.location.reload()}>Try again</button></div>;
  }
  if (state === "elsewhere") {
    return <div className="card"><h2>This test is open in another tab</h2><p>Go on in that tab, or reload this page to continue here.</p></div>;
  }
  if (state === "starting") {
    return <div className="card"><p>This test is proctored. Follow the steps on the screen to begin.</p><p className="muted">If nothing appears, allow the camera for this site and reload the page.</p></div>;
  }
  return <HeldSeconds.Provider value={held}>
    {state === "failed" && <p className="notice" role="status">{message} You can take the test; this has been noted.</p>}
    {children}
  </HeldSeconds.Provider>;
}
