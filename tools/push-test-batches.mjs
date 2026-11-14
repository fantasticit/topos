/** 为 Windows cmd/pnpm 包装器保留余量；只拆分文件列表，不缩减测试选择。 */
export function splitTestArguments(args, tests, platform) {
  if (platform !== 'win32' || !tests?.length) {
    return [args];
  }
  const prefix = args.slice(0, args.length - tests.length);
  const size = (parts) => parts.reduce((sum, part) => sum + JSON.stringify(part).length + 1, 64);
  const batches = [];
  let current = [...prefix];
  for (const file of tests) {
    if (size([...prefix, file]) >= 6000) {
      throw new Error('单个测试文件参数超过 Windows 命令行预算。');
    }
    if (size([...current, file]) >= 6000) {
      batches.push(current);
      current = [...prefix];
    }
    current.push(file);
  }
  batches.push(current);
  return batches;
}

export function runTestBatches(script, batches, invoke) {
  for (const args of batches) {
    const result = invoke(args);
    if (result.status !== 0) {
      const exitCode = result.status ?? 1;
      const error = new Error(`${script} 门禁失败（退出码 ${String(exitCode)}）`);
      error.exitCode = exitCode;
      throw error;
    }
  }
}

const DESKTOP_TEST_ARGS = [
  '--filter',
  'topos-desktop',
  'exec',
  'vitest',
  'run',
  '--config',
  'vitest.push.config.ts',
];

export function pnpmArgsForPlan(plan) {
  if (plan.script === 'test:bdd') {
    if (!plan.tests?.length) {
      throw new Error('BDD 门禁必须列出至少一个 feature。');
    }
    return ['run', 'test:bdd', ...plan.tests];
  }
  if (plan.script === 'test:desktop') {
    return DESKTOP_TEST_ARGS;
  }
  if (['test', 'test:coverage'].includes(plan.script) && plan.packages.includes('topos-desktop')) {
    throw new Error('推送门禁的桌面测试必须使用无需构建的入口。');
  }
  if (plan.script === 'test:browser') {
    const [name] = plan.packages;
    if (!name || plan.packages.length !== 1) {
      throw new Error('浏览器测试计划必须且只能指定一个包。');
    }
    return ['--filter', name, 'run', 'test:browser', ...(plan.tests ?? [])];
  }
  if (plan.script === 'test:audit' || plan.script === 'test:files') {
    const [name] = plan.packages;
    if (!name || plan.packages.length !== 1 || !plan.tests?.length) {
      throw new Error('精确测试计划必须且只能指定一个包，并列出至少一份用例。');
    }
    const command =
      name === 'topos-desktop' ? DESKTOP_TEST_ARGS : ['--filter', name, 'exec', 'vitest', 'run'];
    return [...command, ...plan.tests];
  }
  const filters = plan.packages.flatMap((name) => ['--filter', name]);
  return ['--recursive', ...filters, 'run', plan.script];
}

export function pnpmBatchesForPlan(plan, platform = process.platform) {
  const tests = ['test:files', 'test:audit', 'test:browser', 'test:bdd'].includes(plan.script)
    ? plan.tests
    : undefined;
  return splitTestArguments(pnpmArgsForPlan(plan), tests, platform);
}
