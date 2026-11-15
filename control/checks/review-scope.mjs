import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { touchesInterface } from '../../tools/check-pr-report.mjs';

const cases = [
  'packages/topos-ui/src/shared/lib/process-names.ts',
  'packages/topos-app/src/main.tsx',
  'packages/topos-app/gallery/derived-cards-impl.tsx',
  'packages/topos-cli/src/commands/daemon.ts',
  'packages/topos-plugin-artifact/src/Card.tsx',
  'packages/topos-plugin-artifact/src/nested/card.css',
  'packages/topos-plugin-artifact/src/nested/surface-api/index.ts',
  'packages/topos-plugin-artifact/src/surface-state.ts',
  'packages/topos-plugin-artifact/src/nested/storage.ts',
  'distribution/topos-plugin-bundles.json',
  'control/config.yaml',
];

const deviceEvidence = [
  'openspec/changes/topos-evidence/tasks.md',
  'openspec/changes/topos-evidence/assets/native-dark.png',
];

const launcher = 'node_modules/@fantasticit/sumi/dist/bin.js';
const problems = [];
const flow = readFileSync('control/flows/check.flow.yaml', 'utf8');

// 评审引用的测试证据只能来自 review/validation；ux 与 behavior 必须绑定它，plugin-boundary 不引用测试。
const VALIDATION_BOUND = new Map([
  ['ux', 'validationStep: review/validation'],
  ['plugin-boundary', null],
  ['behavior', 'validationStep: review/validation'],
]);

for (const [rubric, validation] of VALIDATION_BOUND) {
  const source = readFileSync(`control/rubrics/${rubric}.yaml`, 'utf8');
  if (/^\s+scope:/m.test(source)) {
    problems.push(`${rubric} 评审被路径范围限制，不能覆盖完整变更。`);
  }
  const step = [
    `  - id: review/${rubric}`,
    '    use: review/rubric',
    `    with: { rubric: ${rubric}, mode: advisory${validation ? `, ${validation}` : ''} }`,
    '    when: tier >= runtime and step:review/validation == pass',
  ].join('\n');
  if (!flow.includes(step)) {
    problems.push(`${rubric} 的必需 runtime 评审步骤未接入 check 流程。`);
  }
}

// 受影响测试回执的接线：exec 步骤与 validation 步骤缺一不可。
const RECEIPT_WIRING = [
  ['tests/affected-receipt', 'argv: [node, tools/affected-tests-receipt.mjs, verify]'],
  ['review/validation', '- { id: affected-tests, step: tests/affected-receipt, required: true }'],
  ['review/validation', '- { id: review-scope, step: review-scope, required: true }'],
  ['review/device-acceptance', 'validationStep: review/validation'],
  ['review/omission', 'auditOf: review/behavior'],
  ['review/omission', 'validationStep: review/validation'],
];
for (const [stepId, fragment] of RECEIPT_WIRING) {
  const start = flow.indexOf(`  - id: ${stepId}\n`);
  const end = start >= 0 ? flow.indexOf('\n  - ', start + 1) : -1;
  const block = start >= 0 ? flow.slice(start, end >= 0 ? end : undefined) : '';
  if (!block.includes(fragment)) {
    problems.push(`check 流程的 ${stepId} 步骤缺少「${fragment}」。`);
  }
}
const DISPATCH_GROUPS = {
  general: ['ux', 'plugin-boundary', 'architecture', 'clean-code', 'domain', 'behavior'],
  interface: ['device-acceptance'],
};
for (const [group, rubrics] of Object.entries(DISPATCH_GROUPS)) {
  for (const rubric of rubrics) {
    const source = readFileSync(`control/rubrics/${rubric}.yaml`, 'utf8');
    if (!source.split('\n').includes(`dispatchGroup: ${group}`)) {
      problems.push(`${rubric} 未接入 ${group} 评审分组。`);
    }
  }
}

// 机检先于评审：每个 LLM 评审步骤都以 review/validation 通过为前提。机检不过时评审判不适用、不派代理，
// 总结论由 validation 的 blocked 决定。
for (const match of flow.matchAll(
  /^ {2}- id: (review\/[\w-]+)\n {4}use: review\/rubric\n[\s\S]*?(?=^ {2}- |(?![\s\S]))/gmu,
)) {
  const tier = ['review/security', 'review/omission'].includes(match[1]) ? 'full' : 'runtime';
  if (!match[0].includes(`when: tier >= ${tier} and step:review/validation == pass`)) {
    problems.push(`${match[1]} 未在 ${tier} 档以 review/validation 通过为前提。`);
  }
}

for (const path of cases) {
  const run = spawnSync(process.execPath, [launcher, 'context', '--json', path], {
    encoding: 'utf8',
  });
  if (run.status !== 0) {
    problems.push(`无法查询 ${path} 的约束：${run.stderr.trim()}`);
    continue;
  }
  const refs = JSON.parse(run.stdout).items.map((item) => item.ref);
  for (const rubric of VALIDATION_BOUND.keys()) {
    if (!refs.some((ref) => ref.startsWith(`rubric:${rubric}#`))) {
      problems.push(`${path} 未命中 ${rubric} 评审。`);
    }
  }
  const deviceReview = refs.includes('rubric:device-acceptance#A1');
  if (deviceReview !== touchesInterface([path])) {
    problems.push(`${path} 的真机评审范围与 PR 附件门禁不一致。`);
  }
}

for (const path of [
  'packages/topos-app/src/main.tsx',
  'packages/topos-cli/src/commands/daemon.ts',
]) {
  const run = spawnSync(process.execPath, ['control/checks/device-evidence.mjs'], {
    input: JSON.stringify({ files: [path, deviceEvidence[0]], deleted: [deviceEvidence[1]] }),
    encoding: 'utf8',
  });
  const expected = touchesInterface([path]) ? deviceEvidence.toSorted() : [];
  const injected = run.status === 0 ? JSON.parse(run.stdout).plan.inject : null;
  const files = injected?.flatMap((injection) =>
    injection.obligations.flatMap((obligation) => obligation.target.files),
  );
  if (JSON.stringify(files) !== JSON.stringify(expected)) {
    problems.push(`${path} 的真机证据未正确进入评审范围。`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) {
    process.stderr.write(`${problem}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`评审范围样本通过（${cases.length} 条路径与真机证据接线）。\n`);
}
