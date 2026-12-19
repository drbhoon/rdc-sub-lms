"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";

/**
 * The phone side of proctoring is the proctor service's own script (rdc-proctor/static/proctor.js), loaded
 * from the service so the campus test and LMS run exactly the same code. These wrappers only load it and
 * hand it what LMS knows.
 */

type RefImages = { straight: string; turn_a: string; turn_b: string };
type Controller = { finish(): Promise<void>; stop(): void };
type ProctorApi = {
  captureReference(opts: { onDone(images: RefImages): Promise<string | undefined>; onCancel?(): void }): void;
  start(opts: { base: string; sessionId: string; token: string; onAllowed(): void; onEnded(message: string): void; onError?(message: string): void }): Controller;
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

  async function open() {
    setMessage("");
    setBusy(true);
    try {
      const api = await loadProctor(base);
      api.captureReference({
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
  const [state, setState] = useState<"starting" | "allowed" | "ended" | "failed">("starting");
  const [message, setMessage] = useState("");
  const controller = useRef<Controller | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Started a tick later, so React's development double-mount does not open two consent screens.
    const timer = window.setTimeout(() => {
      loadProctor(base).then((api) => {
        if (cancelled) return;
        controller.current = api.start({
          base, sessionId, token,
          onAllowed: () => setState("allowed"),
          onEnded: (text) => { setMessage(text); setState("ended"); },
          onError: (text) => { setMessage(text); setState(watchOnly ? "failed" : "ended"); },
        });
      }, (error: Error) => {
        if (cancelled) return;
        setMessage(`Proctoring could not start: ${error.message}.`);
        setState(watchOnly ? "failed" : "ended");
      });
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); controller.current?.stop(); controller.current = null; };
  }, [base, sessionId, token, watchOnly]);

  if (state === "ended") {
    return <div className="card"><h2>Test stopped</h2><p>{message}</p></div>;
  }
  if (state === "starting") {
    return <div className="card"><p>This test is proctored. Follow the steps on the screen to begin.</p><p className="muted">If nothing appears, allow the camera for this site and reload the page.</p></div>;
  }
  return <>
    {state === "failed" && <p className="notice" role="status">{message} You can take the test; this has been noted.</p>}
    {children}
  </>;
}
