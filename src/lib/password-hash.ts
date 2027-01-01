/**
 * Password hashing. bcrypt runs in native code on a worker thread, so it never blocks the event loop, and only a
 * few hashes run at a time: a burst of sign-ins waits in a short queue and the rest is told to retry, instead of
 * taking the whole server down with it.
 */
import { hash, verify } from "@node-rs/bcrypt";
import { AppError } from "./errors";

const COST = 12;
const CONCURRENCY = Math.max(1, Number(process.env.AUTH_HASH_CONCURRENCY ?? 1));
const MAX_WAITING = Math.max(1, Number(process.env.AUTH_HASH_QUEUE ?? 10));

export function createGate(concurrency: number, maxWaiting: number, maxPerCaller = Math.max(1, Math.floor(maxWaiting / 2))) {
  let running = 0; const waiting: (() => void)[] = []; const perCaller = new Map<string, number>();
  const busy = () => new AppError(503, "BUSY", "Many people are signing in right now. Wait a few seconds and try again.");
  async function run<T>(job: () => Promise<T>): Promise<T> {
    if (running >= concurrency) {
      if (waiting.length >= maxWaiting) throw busy();
      await new Promise<void>((r) => waiting.push(r)); // the finished job hands its slot over, so `running` is unchanged
    } else running++;
    try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
  }
  /** `caller` is an address: one address may hold only part of the queue, so it cannot keep everyone else out. */
  return async <T>(job: () => Promise<T>, caller?: string | null): Promise<T> => {
    if (!caller) return run(job);
    const held = perCaller.get(caller) ?? 0;
    if (held >= maxPerCaller) throw busy();
    perCaller.set(caller, held + 1);
    try { return await run(job); } finally { const n = perCaller.get(caller)! - 1; if (n) perCaller.set(caller, n); else perCaller.delete(caller); }
  };
}
const gate = createGate(CONCURRENCY, MAX_WAITING);
export const hashPassword = (pw: string) => gate(() => hash(pw, { cost: COST }));
export const verifyPassword = (pw: string, stored: string, caller?: string | null) => gate(() => verify(pw, stored), caller);

/** A real hash of a random value: checking against it takes as long as for an existing account. */
let dummy: Promise<string> | null = null;
export const verifyAgainstDummy = async (pw: string, caller?: string | null) => {
  dummy ??= hash(crypto.randomUUID(), { cost: COST });
  await verifyPassword(pw, await dummy, caller);
  return false;
};
