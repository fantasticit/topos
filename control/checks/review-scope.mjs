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

for (const rubric of ['ux', 'plugin-boundary', 'behavior']) {
  const source = readFileSync(`control/rubrics/${rubric}.yaml`, 'utf8');
  if (/^\s+scope:/m.test(source)) {
    problems.push(`${rubric} 评审被路径范围限制，不能覆盖完整变更。`);
  }
  const step = [
    `  - id: review/${rubric}`,
    '    use: review/rubric',
    `    with: { rubric: ${rubric}, mode: advisory${rubric === 'behavior' ? ', validationStep: review/validation' : ''} }`,
    '    when: tier >= runtime',
  ].join('\n');
  if (!flow.includes(step)) {
    problems.push(`${rubric} 的必需 runtime 评审步骤未接入 check 流程。`);
  }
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
    '  - id: review/omission\n    use: review/rubric\n    when: tier >= runtime\n    with:\n      rubric: omission\n      validationStep: review/validation\n      auditOf: review/behavior',
  )
) {
  problems.push('遗漏评审未引用当前 runtime 验证回执。');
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
