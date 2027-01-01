/**
 * Reads CSV text (RFC 4180): quoted fields, embedded line breaks, a BOM, and comma, semicolon or tab as separator.
 * Empty rows are skipped. Stops at the limits, so a small file of separators or line breaks cannot fill the memory.
 */
export function parseCsv(text: string, maxRows: number, maxColumns = 200): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const first = s.slice(0, 100_000).split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, "");
  const sep = [",", ";", "\t"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  const endCell = () => { if (row.length >= maxColumns) throw new Error(`more than ${maxColumns} columns`); row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.some((x) => x.trim() !== "")) { if (rows.length >= maxRows) throw new Error(`more than ${maxRows} rows`); rows.push(row); } row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) endCell();
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; endRow(); }
    else cell += c;
  }
  if (quoted) throw new Error("A quoted value is not closed");
  if (cell !== "" || row.length) endRow();
  return rows;
}
/** Files saved by Excel on Arabic Windows are often in the Windows-1256 encoding. */
export function decodeText(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1256").decode(bytes); }
}
