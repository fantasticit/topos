const isBrowserTest = (file) => /\.browser\.(?:test|spec)\.tsx?$/u.test(file);

/** 普通 Vitest 配置排除了真实浏览器用例，必须另走包声明的浏览器入口。 */
export function withBrowserTestPlans(plans, workspaces) {
  const browserPackages = new Set(
    workspaces.filter(({ scripts }) => scripts.includes('test:browser')).map(({ name }) => name),
  );
  const result = [];
  for (const plan of plans) {
    if (plan.script === 'test' || plan.script === 'test:coverage') {
      result.push(plan);
      for (const name of plan.packages.filter((name) => browserPackages.has(name))) {
        result.push({ script: 'test:browser', packages: [name] });
      }
      continue;
    }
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
