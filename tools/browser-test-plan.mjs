const isBrowserTest = (file) => /\.browser\.(?:test|spec)\.tsx?$/u.test(file);

/** 精确选中的浏览器用例单独运行；整包回退由包脚本定义，不额外扩大计划。 */
export function withBrowserTestPlans(plans, _workspaces) {
  const result = [];
  for (const plan of plans) {
    const browserTests = plan.tests?.filter(isBrowserTest) ?? [];
    if (browserTests.length === 0) {
      result.push(plan);
      continue;
    }
    const tests = plan.tests.filter((file) => !isBrowserTest(file));
    if (tests.length > 0) {
      result.push({ ...plan, tests });
    }
    result.push({ script: 'test:browser', packages: plan.packages, tests: browserTests });
  }
  return result;
}
