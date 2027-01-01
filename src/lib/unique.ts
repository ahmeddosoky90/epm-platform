/** The first name of the series name(1), name(2), … that is not taken yet. */
export function nextFree(taken: string[], name: (n: number) => string): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) if (!used.has(name(n))) return name(n);
}
