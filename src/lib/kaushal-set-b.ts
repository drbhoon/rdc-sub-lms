import { BATCHING_SET_B, MATERIALS_SET_B, TECHNICAL_SET_B, type SetBQuestion } from "./kaushal-set-b-bank";
import { SET_B, type KaushalType } from "./kaushal-rules";

/** A random order of the list, without touching it. */
export function shuffled<T>(list: readonly T[], random: () => number = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The ten subjective questions one attempt is dealt.
 *
 * Batching keeps the balance HR chose (July 2026): 7 from the operations-and-safety group and 3 from
 * maintenance-and-troubleshooting, so nobody gets ten of one kind. The others are ten at random from the whole bank.
 */
export function pickSetB(type: KaushalType, random: () => number = Math.random): string[] {
  if (type === "kaushal_batching") {
    const one = shuffled(BATCHING_SET_B.filter((q) => q.group === 1), random).slice(0, 7);
    const two = shuffled(BATCHING_SET_B.filter((q) => q.group === 2), random).slice(0, SET_B.questions - 7);
    return shuffled([...one, ...two], random).map((q) => q.text);
  }
  const bank: SetBQuestion[] = type === "kaushal_tech" ? TECHNICAL_SET_B : MATERIALS_SET_B;
  return shuffled(bank, random).slice(0, SET_B.questions).map((q) => q.text);
}
