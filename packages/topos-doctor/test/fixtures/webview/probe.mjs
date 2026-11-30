/**
 * 在「没有 Node」的那个环境里**真把裸包名用一遍**，把结果吐成一行 JSON。
 *
 * 只 import 成功不算数：一个 import 得进来、一调就炸的模块，在 webview 里同样是
 * 一片空白。所以这里除了加载，还真调四个模块各自的导出，并把返回的**码**带回去。
 *
 * 本脚本自己也跑在那道墙里面，因此**一个 `node:` 都不能引**——路径由调用方以
 * `file:` URL 从 argv 递进来，输出走 `console`，全是全局，不需要任何 import。
 */
import { NO_BUILTIN_SENTINEL } from './loader.mjs';

/** 全局被夺走时抛出来的话里带这个词。 */
const NO_GLOBAL_SENTINEL = 'WEBVIEW_HAS_NO_NODE_GLOBAL';

const [entryUrl, canaryUrl] = globalThis.process.argv.slice(2);

/** 试着加载，返回错误消息；**加载成功返回 `null`**——对照组正是要它非空。 */
async function errorOfLoading(url) {
  try {
    await import(url);
    return null;
  } catch (error) {
    return String(error?.message ?? error);
  }
}

/** webview 里没有 `process`、没有 `Buffer`。碰一下就炸，比"碰巧没碰"说得清。 */
function trapFor(name) {
  const explode = (prop) => {
    throw new Error(`${NO_GLOBAL_SENTINEL}: ${name}.${String(prop)}`);
  };
  return new Proxy(function trapped() {}, {
    get: (_target, prop) => explode(prop),
    apply: () => explode('()'),
    construct: () => explode('new'),
  });
}

const HEALTHY_FACTS = {
  endpoint: {
    configured: true,
    missing: [],
    reachable: true,
    detail: 'HTTP 200',
    sources: {
      userId: 'default',
      workspaceId: 'default',
      baseUrl: 'env',
      apiKey: 'env',
      model: 'file',
    },
  },
  sandbox: {
    available: true,
    backend: 'some-backend',
    enforcement: 'full',
    required: 'full',
    detail: '所承诺的文件效果均由内核强制',
  },
  diagnostics: [{ title: '插件', status: 'ok', detail: '可用' }],
};

const SANDBOX_DOWN_FACTS = {
  ...HEALTHY_FACTS,
  sandbox: {
    ...HEALTHY_FACTS.sandbox,
    available: false,
    backend: undefined,
    enforcement: undefined,
  },
};

/** 真调导出。**在全局被夺走的那段窗口里跑**，所以里面一个 `console` 都不许有。 */
function exerciseExports(doctor) {
  const attribution = doctor.attributeRunFailure({
    status: 'error',
    errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    toolErrorCodes: ['launch-failed'],
  });
  const remedy = doctor.failureRemedyOf(attribution);
  const oversizedToolOutput = doctor.attributeRunFailure({
    status: 'error',
    errorCode: 'TOOL_OUTPUT_BUDGET_EXCEEDED',
  });
  const oversizedToolOutputRemedy = doctor.failureRemedyOf(oversizedToolOutput);
  return {
    exportNames: Object.keys(doctor).sort(),
    verdictHealthy: doctor.doctorVerdict(HEALTHY_FACTS),
    verdictSandboxDown: doctor.doctorVerdict(SANDBOX_DOWN_FACTS),
    belowRequirement: doctor.sandboxBelowRequirement({
      ...HEALTHY_FACTS.sandbox,
      enforcement: 'partial',
    }),
    reportLineCount: doctor.doctorReportLines(HEALTHY_FACTS).length,
    attributionCause: attribution.cause,
    attributionFailureClass: attribution.failureClass,
    attributionToolErrorCode: attribution.toolErrorCode,
    remedyKeys: Object.keys(remedy).sort(),
    remedyNextCount: remedy.next.length,
    remedyNeedsPlatformSandbox: remedy.needsPlatformSandboxRemedy,
    outputBudgetAttribution: oversizedToolOutput,
    outputBudgetNextCount: oversizedToolOutputRemedy.next.length,
  };
}

/** 对照组先跑：那道墙拦不住东西的话，下面的绿一文不值。 */
const result = {
  builtinBlockedBy: await errorOfLoading('data:text/javascript,import %22node:fs%22;'),
  coreValueImportBlockedBy: await errorOfLoading(canaryUrl),
  sentinels: { builtin: NO_BUILTIN_SENTINEL, global: NO_GLOBAL_SENTINEL },
};

const realProcess = globalThis.process;
const realBuffer = globalThis.Buffer;
globalThis.process = trapFor('process');
globalThis.Buffer = trapFor('Buffer');

let used;
let usedError = null;
let globalTrapArmedBy = null;
try {
  try {
    globalThis.process.cwd();
  } catch (error) {
    globalTrapArmedBy = String(error?.message ?? error);
  }
  used = exerciseExports(await import(entryUrl));
} catch (error) {
  usedError = String(error?.stack ?? error);
} finally {
  globalThis.process = realProcess;
  globalThis.Buffer = realBuffer;
}

console.log(JSON.stringify({ ...result, globalTrapArmedBy, usedError, ...used }));
