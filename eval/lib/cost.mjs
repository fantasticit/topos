const fields = ['input', 'cacheRead', 'cacheWrite', 'output'];

export function pricesOf(raw) {
  const prices = {};
  for (const engine of ['topos', 'codex']) {
    if (raw[engine] === undefined) {
      continue;
    }
    const price = raw[engine];
    if (!price || !fields.every((field) => Number.isFinite(price[field]) && price[field] >= 0)) {
      throw new Error(`${engine} 需要四项非负每百万 token 美元单价`);
    }
    prices[engine] = Object.fromEntries(fields.map((field) => [field, price[field]]));
  }
  return prices;
}

export function usageCost(usage, scope, price) {
  if (!usage || !price || !['cache-included', 'cache-excluded'].includes(scope)) {
    return null;
  }
  const { inputTokens, cacheReadTokens, cacheWriteTokens = 0, outputTokens } = usage;
  const input =
    scope === 'cache-included' ? inputTokens - cacheReadTokens - cacheWriteTokens : inputTokens;
  const tokens = [input, cacheReadTokens, cacheWriteTokens, outputTokens];
  if (!tokens.every((value) => Number.isFinite(value) && value >= 0)) {
    return null;
  }
  return fields.reduce((sum, field, index) => sum + price[field] * tokens[index], 0) / 1_000_000;
}

export function successCost(trials, engine, meta) {
  const success = trials.filter((trial) => trial.passed).length;
  if (success === 0) {
    return null;
  }
  const scope = engine === 'codex' ? 'cache-included' : meta.toposInputScope;
  const costs = trials.flatMap((trial) =>
    trial.stages.map((stage) => usageCost(stage.usage, scope, meta.prices?.[engine])),
  );
  if (costs.some((cost) => cost === null)) {
    return null;
  }
  return costs.reduce((sum, cost) => sum + cost, 0) / success;
}
