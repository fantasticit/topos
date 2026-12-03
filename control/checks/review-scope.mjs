import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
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

// 日常只保留两个结论，专项留在 full；所有评审仍须先核对本次验证回执。
const RUNTIME_RUBRICS = ['quality', 'behavior'];
const FULL_RUBRICS = [
  'ux',
  'plugin-boundary',
  'architecture',
  'clean-code',
  'device-acceptance',
  'domain',
  'security',
  'omission',
];
const steps = parse(flow).steps;
const reviewSteps = steps.filter((step) => step.use === 'review/rubric');
const runtime = reviewSteps.filter((step) => step.when?.includes('tier >= runtime'));
if (
  JSON.stringify(runtime.map((step) => step.with.rubric).toSorted()) !==
  JSON.stringify(RUNTIME_RUBRICS.toSorted())
) {
  problems.push('runtime 必须且只能派发 quality 与 behavior 两个评审结论。');
}
for (const rubric of [...RUNTIME_RUBRICS, ...FULL_RUBRICS]) {
  const step = reviewSteps.find((candidate) => candidate.id === `review/${rubric}`);
  const tier = RUNTIME_RUBRICS.includes(rubric) ? 'runtime' : 'full';
  if (step?.when !== `tier >= ${tier} and step:review/validation == pass`) {
    problems.push(`${rubric} 未在 ${tier} 档以 review/validation 通过为前提。`);
  }
}
for (const rubric of RUNTIME_RUBRICS) {
  const step = reviewSteps.find((candidate) => candidate.id === `review/${rubric}`);
  if (step?.with.validationStep !== 'review/validation' || step.required === false) {
    problems.push(`${rubric} 必须绑定验证回执且不得降为非必需评审。`);
  }
}
const behavior = parse(readFileSync('control/rubrics/behavior.yaml', 'utf8'));
const fullItems = new Map(behavior.items.map((item) => [item.id, item]));
for (const id of [
  'scope-and-accounting',
  'end-to-end-wire',
  'discriminating-evidence',
  'D1',
  'design-evidence',
  'user-flow',
  'copy-and-theme',
  'A1',
]) {
  if (!fullItems.has(id)) {
    problems.push(`behavior 缺少日常验收条目 ${id}。`);
  }
}
for (const id of ['scope-and-accounting', 'end-to-end-wire', 'discriminating-evidence']) {
  if (fullItems.get(id)?.scope !== undefined) {
    problems.push(`behavior 的 ${id} 不得限制路径范围。`);
  }
}

// 受影响测试回执的接线：exec 步骤与 validation 步骤缺一不可。
const RECEIPT_WIRING = [
  ['tests/affected-receipt', 'argv: [node, tools/affected-tests-receipt.mjs, verify]'],
  ['review/validation', '- { id: affected-tests, step: tests/affected-receipt, required: true }'],
  ['review/validation', '- { id: review-scope, step: review-scope, required: true }'],
  ['review/quality', 'validationStep: review/validation'],
  ['review/behavior', 'validationStep: review/validation'],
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
  general: ['quality', 'ux', 'plugin-boundary', 'architecture', 'clean-code', 'domain', 'behavior'],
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

for (const path of cases) {
  const run = spawnSync(process.execPath, [launcher, 'context', '--json', path], {
    encoding: 'utf8',
  });
  if (run.status !== 0) {
    problems.push(`无法查询 ${path} 的约束：${run.stderr.trim()}`);
    continue;
  }
  const refs = JSON.parse(run.stdout).items.map((item) => item.ref);
  for (const rubric of [...RUNTIME_RUBRICS, 'ux', 'plugin-boundary']) {
    if (!refs.some((ref) => ref.startsWith(`rubric:${rubric}#`))) {
      problems.push(`${path} 未命中 ${rubric} 评审。`);
    }
  }
  const deviceReview = refs.includes('rubric:device-acceptance#A1');
  if (refs.includes('rubric:behavior#A1') !== deviceReview) {
    problems.push(`${path} 的日常真机评审范围与专项不一致。`);
  }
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
  const expectedInjections = expected.length
    ? ['behavior', 'device-acceptance'].map((rubric) => ({
        step: `review/${rubric}`,
        obligations: [
          {
            id: `${rubric}-device-evidence-files`,
            type: 'rubric-item',
            target: { rubric, item: 'A1', files: expected },
            required: false,
          },
        ],
      }))
    : [];
  if (JSON.stringify(injected) !== JSON.stringify(expectedInjections)) {
    problems.push(`${path} 的真机证据未同时进入日常行为评审与 full 专项。`);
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
