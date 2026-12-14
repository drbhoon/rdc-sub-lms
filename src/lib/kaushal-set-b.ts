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

/** The questions built into the program for a certification: used until HR uploads a bank of their own. */
export function builtInSetB(type: KaushalType): readonly SetBQuestion[] {
  return type === "kaushal_batching" ? BATCHING_SET_B : type === "kaushal_tech" ? TECHNICAL_SET_B : MATERIALS_SET_B;
}

/** The pool an attempt is dealt from: HR's uploaded bank when there is one, otherwise the built-in list. */
export function setBPool(type: KaushalType, uploaded?: readonly SetBQuestion[] | null): readonly SetBQuestion[] {
  return uploaded && uploaded.length ? uploaded : builtInSetB(type);
}

/** Batching keeps this balance (HR, July 2026): this many from group 1, the rest from group 2. */
const BATCHING_FROM_GROUP_ONE = 7;

/**
 * The ten subjective questions one attempt is dealt.
 *
 * Batching keeps the balance HR chose: 7 from the operations-and-safety group (1) and 3 from
 * maintenance-and-troubleshooting (2), so nobody gets ten of one kind. That needs a pool with both groups, which the
 * built-in list and an upload carrying a Group column both have. Anything else is ten at random from the whole pool.
 */
export function pickSetB(type: KaushalType, random: () => number = Math.random, uploaded?: readonly SetBQuestion[] | null): string[] {
  const pool = setBPool(type, uploaded);
  if (type === "kaushal_batching") {
    const groupOne = pool.filter((q) => q.group === 1);
    const groupTwo = pool.filter((q) => q.group === 2);
    const fromTwo = SET_B.questions - BATCHING_FROM_GROUP_ONE;
    if (groupOne.length >= BATCHING_FROM_GROUP_ONE && groupTwo.length >= fromTwo) {
      const one = shuffled(groupOne, random).slice(0, BATCHING_FROM_GROUP_ONE);
      const two = shuffled(groupTwo, random).slice(0, fromTwo);
      return shuffled([...one, ...two], random).map((q) => q.text);
    }
  }
  return shuffled(pool, random).slice(0, SET_B.questions).map((q) => q.text);
}
