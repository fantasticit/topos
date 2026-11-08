export function listAllows(ids: readonly string[], id: string): boolean {
  return ids.length === 0 || ids.includes(id);
}
