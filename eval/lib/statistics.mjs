export function quantile(values, p) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  return sorted[lo] + (sorted[Math.ceil(index)] - sorted[lo]) * (index - lo);
}

const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

function bootstrap(differences) {
  if (differences.length < 10) {
    return null;
  }
  let state = 1779033703;
  const dice = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const samples = Array.from({ length: 2000 }, () =>
    average(differences.map(() => differences[Math.floor(dice() * differences.length)])),
  );
  return [quantile(samples, 0.025), quantile(samples, 0.975)];
}

export function pairedDifference(trials) {
  const cases = new Map();
  const pairs = new Map();
  for (const trial of trials) {
    const key = JSON.stringify([trial.caseId, trial.repeat]);
    const pair = pairs.get(key) ?? {};
    if (Object.hasOwn(pair, trial.engine)) {
      throw new Error('报告含重复试验');
    }
    pair[trial.engine] = trial.passed;
    pairs.set(key, pair);
  }
  let matched = 0;
  for (const [key, pair] of pairs) {
    if (pair.topos === undefined || pair.codex === undefined) {
      continue;
    }
    const [caseId] = JSON.parse(key);
    const differences = cases.get(caseId) ?? [];
    differences.push(Number(pair.topos) - Number(pair.codex));
    cases.set(caseId, differences);
    matched += 1;
  }
  const differences = [...cases.values()].map(average);
  return {
    matched,
    cases: cases.size,
    difference: differences.length ? average(differences) : null,
    interval: bootstrap(differences),
  };
}
