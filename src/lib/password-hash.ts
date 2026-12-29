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

export function createGate(concurrency: number, maxWaiting: number) {
  let running = 0; const waiting: (() => void)[] = [];
  return async function run<T>(job: () => Promise<T>): Promise<T> {
    if (running >= concurrency) {
      if (waiting.length >= maxWaiting) throw new AppError(503, "BUSY", "Many people are signing in right now. Wait a few seconds and try again.");
      await new Promise<void>((r) => waiting.push(r)); // the finished job hands its slot over, so `running` is unchanged
    } else running++;
    try { return await job(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
  };
}
const gate = createGate(CONCURRENCY, MAX_WAITING);
export const hashPassword = (pw: string) => gate(() => hash(pw, { cost: COST }));
export const verifyPassword = (pw: string, stored: string) => gate(() => verify(pw, stored));

/** A real hash of a random value: checking against it takes as long as for an existing account. */
let dummy: Promise<string> | null = null;
export const verifyAgainstDummy = async (pw: string) => {
  dummy ??= hash(crypto.randomUUID(), { cost: COST });
  await verifyPassword(pw, await dummy);
  return false;
};
