import { loadConfiguration, loadSources, runCucumber } from '@cucumber/cucumber/api';

import { selectBdd } from '../tools/core-test-plan.mjs';

const explicit = process.argv.slice(2);
const paths = explicit.length ? explicit : selectBdd(['package.json']);
const { runConfiguration } = await loadConfiguration({
  provided: { paths, import: ['e2e/steps/*.ts'], format: ['progress'] },
});

// 交给 Cucumber 解释文件、目录、glob 和行号；任一选择没有场景都不能被其他选择的成功掩盖。
const empty = [];
for (const selector of paths) {
  const { plan, errors } = await loadSources({ ...runConfiguration.sources, paths: [selector] });
  if (errors.length > 0) {
    for (const { uri, message } of errors) {
      process.stderr.write(`${uri}：${message}\n`);
    }
    process.exit(1);
  }
  if (plan.length === 0) {
    empty.push(selector);
  }
}
if (!paths.length || empty.length) {
  process.stderr.write(`BDD 未匹配场景：${empty.join('、') || '所有 feature'}。\n`);
  process.exit(1);
}
const { success } = await runCucumber(runConfiguration);
process.exitCode = success ? 0 : 1;
