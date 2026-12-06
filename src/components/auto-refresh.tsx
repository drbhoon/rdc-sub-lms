"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Shown while something is being worked out on the server (scoring): asks the page for fresh data every few seconds. */
export function AutoRefresh({ seconds = 6 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
