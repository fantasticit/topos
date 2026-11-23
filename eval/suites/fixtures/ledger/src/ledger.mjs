export function applyEvents(events) {
  const balances = {};
  for (const event of events) {
    const key = event.account;
    balances[key] = (balances[key] ?? 0) + event.delta;
  }
  return balances;
}
