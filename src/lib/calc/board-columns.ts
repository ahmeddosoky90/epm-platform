/** Puts a status into the board column that already holds statuses of the same category. */
export function placeStatus<C extends { statusIds: string[] }>(columns: C[], status: { id: string; category: string }, statuses: { id: string; category: string }[]): C[] {
  if (!columns.length || columns.some((c) => c.statusIds.includes(status.id))) return columns;
  const cat = new Map(statuses.map((s) => [s.id, s.category]));
  let at = columns.findIndex((c) => c.statusIds.some((id) => cat.get(id) === status.category));
  if (at < 0) at = status.category === "TODO" ? 0 : status.category === "DONE" ? columns.length - 1 : Math.min(1, columns.length - 1);
  return columns.map((c, i) => (i === at ? { ...c, statusIds: [...c.statusIds, status.id] } : c));
}
