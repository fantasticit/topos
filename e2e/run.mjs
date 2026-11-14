import { loadConfiguration, runCucumber } from '@cucumber/cucumber/api';

import { selectBdd } from '../tools/core-test-plan.mjs';

const explicit = process.argv.slice(2);
const paths = explicit.length ? explicit : selectBdd(['package.json']);
const { runConfiguration } = await loadConfiguration({
  provided: {
    paths,
    import: ['e2e/steps/*.ts'],
    format: ['progress'],
  },
});

const counts = new Map();
const cases = new Map();
for (const path of paths) {
  counts.set(path, 0);
}
const { success } = await runCucumber(runConfiguration, {}, (message) => {
  if (message.pickle) {
    cases.set(message.pickle.id, message.pickle.uri);
  }
  if (message.testCase) {
    cases.set(message.testCase.id, cases.get(message.testCase.pickleId));
  }
  if (message.testCaseStarted) {
    const path = cases.get(message.testCaseStarted.testCaseId);
    if (path) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
});
const empty = [...counts].filter(([, count]) => count === 0).map(([path]) => path);
if (!counts.size || empty.length) {
  process.stderr.write(`BDD 未执行场景：${empty.join('、') || '所有 feature'}。\n`);
}
process.exitCode = success && counts.size && !empty.length ? 0 : 1;
