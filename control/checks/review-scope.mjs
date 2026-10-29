import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const cases = [
  {
    path: 'packages/topos-ui/src/shared/lib/process-names.ts',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-app/gallery/derived-cards-impl.tsx',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-host/src/errors.ts',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-cli/src/commands/daemon.ts',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-core/src/security/approval-verdict.ts',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-plugin-subagent/src/presentation.ts',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'packages/topos-plugin-artifact/README.md',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'distribution/topos-plugin-bundles.json',
    present: ['ux', 'plugin-boundary', 'behavior', 'device-acceptance', 'domain'],
  },
  {
    path: 'tools/guard-push-review.mjs',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'tools/push-basic-checks.mjs',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
  {
    path: 'control/config.yaml',
    present: ['ux', 'plugin-boundary', 'behavior'],
  },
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

// 受影响测试回执的接线：exec 步骤、validation 步骤与 device-acceptance 的人工确认档位缺一不可。
const RECEIPT_WIRING = [
  ['tests/affected-receipt', 'argv: [node, tools/affected-tests-receipt.mjs, verify]'],
  ['review/validation', '- { id: affected-tests, step: tests/affected-receipt, required: true }'],
  ['review/device-acceptance', 'mode: human-confirmed'],
  ['review/device-acceptance', 'validationStep: review/validation'],
];
for (const [stepId, fragment] of RECEIPT_WIRING) {
  const start = flow.indexOf(`  - id: ${stepId}\n`);
  const end = start >= 0 ? flow.indexOf('\n  - ', start + 1) : -1;
  const block = start >= 0 ? flow.slice(start, end >= 0 ? end : undefined) : '';
  if (!block.includes(fragment)) {
    problems.push(`check 流程的 ${stepId} 步骤缺少「${fragment}」。`);
  }
}
const deviceRubric = readFileSync('control/rubrics/device-acceptance.yaml', 'utf8');
if (/尚无新 head 报告而判失败|推送后待验收/u.test(deviceRubric)) {
  problems.push('device-acceptance 准则仍含「推送后再验」的放行条款。');
}
if (!deviceRubric.includes('ux-design-workflow.md')) {
  problems.push('device-acceptance 准则没有引用真机证据规则的唯一正文。');
}
if (
  !flow.includes(
    '  - id: review/validation\n    use: review/validation\n    when: tier >= runtime\n    with:\n      suites:\n        - { id: review-scope, step: review-scope, required: true }',
  )
) {
  problems.push('评审范围检查未接入当前 runtime 验证回执。');
}
if (
  !flow.includes(
    '  - id: review/omission\n    use: review/rubric\n    when: tier >= runtime and step:review/validation == pass\n    with:\n      rubric: omission\n      validationStep: review/validation\n      auditOf: review/behavior',
  )
) {
  problems.push('遗漏评审未引用当前 runtime 验证回执。');
}

// 机检先于评审：每个 LLM 评审步骤都以 review/validation 通过为前提。机检不过时评审判不适用、不派代理，
// 总结论仍由 validation 的 blocked 决定；否则一次红测试要先烧掉九个评审代理才暴露。
for (const match of flow.matchAll(
  /^ {2}- id: (review\/[\w-]+)\n {4}use: review\/rubric\n[\s\S]*?(?=^ {2}- |(?![\s\S]))/gmu,
)) {
  if (!match[0].includes('when: tier >= runtime and step:review/validation == pass')) {
    problems.push(`${match[1]} 没有以 review/validation 通过为前提。`);
  }
}

for (const sample of cases) {
  if (!existsSync(sample.path)) {
    problems.push(`评审范围样本不存在：${sample.path}`);
    continue;
  }
  const run = spawnSync(process.execPath, [launcher, 'context', '--json', sample.path], {
    encoding: 'utf8',
  });
  if (run.status !== 0) {
    problems.push(`无法查询 ${sample.path} 的约束：${run.stderr.trim()}`);
    continue;
  }
  const refs = JSON.parse(run.stdout).items.map((item) => item.ref);
  for (const rubric of sample.present) {
    if (!refs.some((ref) => ref.startsWith(`rubric:${rubric}#`))) {
      problems.push(`${sample.path} 未命中 ${rubric} 评审。`);
    }
  }
  for (const rubric of sample.absent ?? []) {
    if (refs.some((ref) => ref.startsWith(`rubric:${rubric}#`))) {
      problems.push(`${sample.path} 意外命中 ${rubric} 评审。`);
    }
  }
}

if (problems.length > 0) {
  for (const problem of problems) {
    process.stderr.write(`${problem}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`评审范围样本通过（${cases.length} 条路径）。\n`);
}
