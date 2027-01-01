"use client";

import { useRouter } from "next/navigation";

/** "Rank by" dropdown for the leaderboard: choosing goes straight to that ranking. */
export function RankBySelect({ value, options }: { value: string; options: { key: string; label: string }[] }) {
  const router = useRouter();
  return <label className="rank-by">Rank by{" "}
    <select value={value} onChange={(event) => router.push(`/learn/leaderboard?by=${event.target.value}`)}>
      {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
    </select>
  </label>;
}
