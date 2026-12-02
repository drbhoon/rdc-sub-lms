/** Used by the two reel upload forms, in the browser: read a video's length, and send it showing how far it has got. */

/** How long a video is, read before anything is sent. Null if the browser cannot tell; it never keeps the form waiting. */
export function videoSeconds(file: File, waitMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement("video");
    let settled = false;
    const done = (seconds: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    // Some phones never report on a video that is not on the page; the server reads the length itself anyway.
    const timer = setTimeout(() => done(null), waitMs);
    probe.preload = "metadata";
    probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : null);
    probe.onerror = () => done(null);
    probe.src = url;
  });
}

/** What to tell the person when the server's answer carries no words of its own. */
export function uploadFailureMessage(status: number): string {
  if (status === 0) return "The upload did not go through. Check the connection and try again.";
  if (status === 401) return "You have been signed out. Sign in again, then send the video.";
  if (status === 413) return "The video is too large for the server to accept.";
  if (status === 429) return "Too many requests at once. Wait a minute and try again.";
  return `The upload failed (error ${status}). Please try again.`;
}

/** How long nothing at all may happen before the upload is given up, so it can never sit silently. */
const STALL_MS = 120_000;

/** POST a form with a file in it, reporting the percentage sent. Always settles, with a message to show. */
export function sendForm(url: string, data: FormData, onPercent: (percent: number) => void): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    let stalled = false;
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { stalled = true; request.abort(); }, STALL_MS);
    };
    const finish = (ok: boolean, message: string) => { clearTimeout(timer); resolve({ ok, message }); };
    request.upload.onprogress = (event) => {
      watch();
      if (event.lengthComputable && event.total) onPercent(Math.min(100, Math.floor(event.loaded / event.total * 100)));
    };
    request.onload = () => {
      let message = "";
      try { message = String((JSON.parse(request.responseText) as { message?: string }).message ?? ""); } catch { /* an error page from a proxy, not our answer */ }
      const ok = request.status >= 200 && request.status < 300;
      finish(ok, message || (ok ? "" : uploadFailureMessage(request.status)));
    };
    request.onerror = () => finish(false, uploadFailureMessage(0));
    request.onabort = () => finish(false, stalled ? "The upload stopped moving and was given up. Check the connection and try again." : uploadFailureMessage(0));
    request.open("POST", url);
    watch();
    request.send(data);
  });
}
