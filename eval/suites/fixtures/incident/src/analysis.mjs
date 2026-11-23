export function summarize(rows) {
  const result = new Map();
  for (const row of rows) {
    result.set(row.service, (result.get(row.service) ?? 0) + 1);
  }
  return [...result].map(([service, count]) => ({ service, count }));
}
