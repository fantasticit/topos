import process from 'node:process';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { installProbe } from './probe.mjs';
import { scenarios as defaults, dismiss } from '../../../../tools/r27g-scenarios.mjs';
import { summarize } from './report.mjs';
import { beginTrace } from './trace.mjs';
import { prepareAppearance } from './appearance.mjs';
import { createDriver, invokeFrames, waitStable } from './page-driver.mjs';
import { failureEvidence } from './failure-evidence.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(app, 'package.json'));
const { chromium } = require('playwright');
const base = process.env.R27G_URL ?? 'http://127.0.0.1:5177/';
const out = process.env.R27G_OUT ?? '/private/tmp/topos-r27g-report';
const repetitions = Number(process.env.R27G_REPEATS ?? 3);
const timeout = Number(process.env.R27G_TIMEOUT ?? 10000);
const scenarios = process.env.R27G_PLAN
  ? JSON.parse(await readFile(process.env.R27G_PLAN, 'utf8'))
  : defaults;
if (process.argv.includes('--print-plan')) {
  console.log(JSON.stringify(defaults, null, 2));
  process.exit(0);
}
await mkdir(out, { recursive: true });
const report = {
  schema: 2,
  started: new Date().toISOString(),
  base,
  mode: process.env.R27G_MODE ?? 'unspecified',
  profiling: process.env.R27G_PROFILE === '1',
  repetitions,
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: app, encoding: 'utf8' }).trim(),
  platform: process.platform,
  results: [],
  errors: [],
  interventions: [],
  cleanup: [],
};
const save = () => writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
let browser;
function installInputProbe() {
  window.__r27gInput = [];
  for (const name of ['pointerdown', 'keydown', 'input', 'pointerover']) {
    addEventListener(
      name,
      (event) => {
        const at = performance.timeOrigin + event.timeStamp;
        requestAnimationFrame(() =>
          window.__r27gInput.push({
            name,
            at,
            nextRafMs: performance.timeOrigin + performance.now() - at,
          }),
        );
      },
      true,
    );
  }
}
async function failed(page, result, error) {
  result.status = 'unavailable';
  result.error = error.message;
  result.stack = error.stack;
  result.frameStates = error.frameStates;
  result.cleanupError = error.cleanupError;
  await failureEvidence(page, result, out, `failure-${report.results.indexOf(result)}`);
}
async function finishTrace(page, result) {
  result.frames = await invokeFrames(page, 'stop');
  result.summary = summarize(result.frames);
  result.instrumentationErrors =
    result.evidence?.flatMap((row) => row.document?.instrumentationErrors ?? []) ?? [];
  await save();
}
async function startup(page, condition) {
  const result = { id: '首屏/启动', ...condition, status: 'running' };
  report.results.push(result);
  await save();
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('[data-sidebar]').waitFor({ state: 'visible', timeout: 60000 });
    await waitStable(page, timeout);
    result.status = 'observed';
  } catch (error) {
    await failed(page, result, error);
  } finally {
    await finishTrace(page, result);
  }
}
async function runScenario(page, driver, scenario, condition, repetition) {
  const result = { id: scenario.id, ...condition, repetition, status: 'running' };
  const interventionStart = report.interventions.length;
  report.results.push(result);
  await save();
  try {
    for (const action of dismiss) {
      await driver.act(action);
    }
    for (const action of scenario.setup ?? []) {
      await driver.act(action, true);
    }
    await invokeFrames(page, 'start');
    await waitStable(page, timeout);
    await invokeFrames(page, 'stop');
    await invokeFrames(page, 'start', { selector: scenario.target });
    const began = Date.now();
    for (const action of scenario.actions) {
      await driver.act(action, scenario.inFrames);
    }
    if (scenario.ready) {
      await driver.locate(scenario.ready, scenario.inFrames);
    }
    await waitStable(page, timeout);
    result.inputToRaf = await Promise.all(
      page.frames().map(async (frame) => {
        try {
          return await frame.evaluate(
            (at) => (window.__r27gInput ?? []).filter((r) => r.at >= at),
            began,
          );
        } catch {
          return null;
        }
      }),
    );
    result.actual = await page.evaluate(() => ({
      scheme: document.documentElement.dataset.scheme,
      wallpaper: document.querySelector('[data-background-preview-layer]') ? 'on' : 'off',
    }));
    result.status =
      result.actual.scheme === condition.scheme && result.actual.wallpaper === condition.wallpaper
        ? 'measured'
        : 'condition-mismatch';
  } catch (error) {
    await failed(page, result, error);
  } finally {
    result.interventions = report.interventions.slice(interventionStart);
    await finishTrace(page, result);
    for (const action of scenario.cleanup ?? []) {
      try {
        await driver.act(action, true);
      } catch (error) {
        result.cleanupError = error.message;
      }
    }
    await save();
    console.log(
      `${condition.scheme}/${condition.wallpaper}/${repetition + 1} ${scenario.id}: ${result.status}`,
    );
  }
}
async function runCondition(condition) {
  const { scheme, wallpaper } = condition;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    colorScheme: scheme,
    reducedMotion: 'no-preference',
    ...(process.env.R27G_STORAGE_STATE ? { storageState: process.env.R27G_STORAGE_STATE } : {}),
  });
  let stopTrace;
  let restore;
  try {
    // document 在解析前已存在，documentElement 未必存在；来源分开以免把工具异常算到产品。
    await context.addInitScript({
      content: `try { (${installProbe.toString()})(); window.__r27g.start(); (${installInputProbe.toString()})(); } catch(error) { window.__r27gInstrumentationErrors = [{ source: 'r27g-probe', message: error.message, stack: error.stack }]; }\n//# sourceURL=r27g-instrumentation.js`,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    const driver = createDriver(page, {
      timeout,
      onIntervention: (row) => report.interventions.push({ ...condition, ...row }),
    });
    page.on('pageerror', (error) =>
      report.errors.push({
        ...condition,
        source: 'page',
        error: error.message,
        stack: error.stack,
      }),
    );
    if (process.env.R27G_TRACE === '1') {
      stopTrace = await beginTrace(
        context,
        page,
        path.join(out, `${scheme}-${wallpaper}-trace.json`),
      );
    }
    await startup(page, condition);
    const preparation = { id: '准备/外观条件', ...condition, status: 'running' };
    report.results.push(preparation);
    await save();
    try {
      await invokeFrames(page, 'start');
      restore = await prepareAppearance(page, scheme, wallpaper, driver.act, driver.locate);
      preparation.status = 'configured';
    } catch (error) {
      await failed(page, preparation, error);
    } finally {
      await finishTrace(page, preparation);
    }
    for (let repetition = 0; repetition < repetitions; repetition += 1) {
      for (const scenario of scenarios) {
        if (scenario.requiresWallpaper && wallpaper === 'off') {
          report.results.push({
            id: scenario.id,
            ...condition,
            repetition,
            status: 'not-applicable',
            reason: '关闭壁纸条件不要求滑块',
          });
        } else {
          await runScenario(page, driver, scenario, condition, repetition);
        }
      }
    }
  } finally {
    try {
      await restore?.();
      report.cleanup.push({
        ...condition,
        appearance: restore ? 'restored' : 'not-changed-or-restore-attempted',
      });
    } catch (error) {
      report.cleanup.push({ ...condition, error: error.message });
    }
    try {
      await stopTrace?.();
    } finally {
      await context.close();
      await save();
    }
  }
}
try {
  browser = await chromium.launch({ headless: process.env.R27G_HEADED !== '1' });
  report.browser = browser.version();
  for (const scheme of ['light', 'dark']) {
    for (const wallpaper of ['on', 'off']) {
      try {
        await runCondition({ scheme, wallpaper });
      } catch (error) {
        report.results.push({
          id: '条件/运行失败',
          scheme,
          wallpaper,
          status: 'unavailable',
          error: error.message,
          stack: error.stack,
        });
        await save();
      }
    }
  }
} catch (error) {
  report.fatal = error.message;
} finally {
  try {
    await browser?.close();
    report.cleanup.push({ browser: 'closed' });
  } finally {
    report.finished = new Date().toISOString();
    try {
      report.hostTimings = process.env.R27G_HOST_TIMINGS
        ? (await readFile(process.env.R27G_HOST_TIMINGS, 'utf8'))
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(JSON.parse)
        : { status: 'unavailable', reason: '未提供宿主独立计时；RPC RTT 不等于宿主执行耗时' };
    } catch (error) {
      report.hostTimings = { status: 'unavailable', reason: error.message };
    }
    await save();
  }
}
const missing = report.results.filter((row) =>
  ['unavailable', 'condition-mismatch', 'running'].includes(row.status),
);
const measured = report.results.filter((row) => row.status === 'measured').length;
console.log(
  `报告：${out}/report.json；实测 ${measured} 项；缺失 ${missing.length} 项；页面错误 ${report.errors.length} 项`,
);
if (report.fatal || missing.length || report.errors.length || !measured) {
  process.exitCode = 2;
}

if (report.fatal) {
  console.error(`R27g fatal: ${report.fatal}`);
}
