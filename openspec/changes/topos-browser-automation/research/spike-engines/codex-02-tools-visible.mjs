/**
 * 问题 1、4（不耗额度）：把线程的模型供应方指到本机假模型，直接读 Codex 发给模型的工具清单。
 *
 * 每个场景开一个线程（同一个 app-server 进程），发一轮，记录请求体里的 tools。
 * 场景之间只差 thread/start 的 config，所以清单差异就是该配置的效果。
 *
 * 用法：node codex-02-tools-visible.mjs [场景名...]   不给则全跑
 */
import {
  Codex,
  callExec,
  lastToolOutput,
  mcpStartup,
  sayDone,
  show,
  startProbeServer,
  startSpyModel,
  toolNames,
} from './lib.mjs';

const NAME = 'topos_probe';
const probe = await startProbeServer('codex-02-mcp');
// 假模型第一步用 exec 把 ALL_TOOLS（含延迟加载的嵌套工具）吐出来，拿到输出后收尾。
const nested = [];
const spy = await startSpyModel('codex-02-model', (body) => {
  const output = lastToolOutput(body);
  if (output === undefined) {
    return callExec('text(JSON.stringify(ALL_TOOLS.map((t) => t.name)))');
  }
  nested.push(output);
  return sayDone();
});
const mcp = (path) => ({ mcp_servers: { [NAME]: { url: probe.url(path) } } });
const BUNDLED = ['browser', 'chrome', 'computer-use', 'unified-computer-use'];
const pluginsOff = Object.fromEntries(
  BUNDLED.map((id) => [`plugins."${id}@openai-bundled".enabled`, false]),
);

const SCENARIOS = {
  baseline: {},
  'with-probe': mcp('/mcp/s-probe'),
  'features-off': {
    'features.browser_use': false,
    'features.browser_use_external': false,
    'features.in_app_browser': false,
    'features.computer_use': false,
  },
  'feature-browser_use': { 'features.browser_use': false },
  'feature-browser_use_external': { 'features.browser_use_external': false },
  'feature-in_app_browser': { 'features.in_app_browser': false },
  'feature-computer_use': { 'features.computer_use': false },
  'plugins-off': pluginsOff,
  'plugins-off-nested': {
    plugins: Object.fromEntries(BUNDLED.map((id) => [`${id}@openai-bundled`, { enabled: false }])),
  },
  ...Object.fromEntries(
    BUNDLED.map((id) => [
      `plugin-${id}-nested`,
      { plugins: { [`${id}@openai-bundled`]: { enabled: false } } },
    ]),
  ),
  'features-off-nested': {
    features: {
      browser_use: false,
      browser_use_external: false,
      in_app_browser: false,
      computer_use: false,
    },
  },
  // 本机 config.toml 里有完整的 [mcp_servers.node_repl]，所以这一条能成立。
  'node_repl-off': { 'mcp_servers.node_repl.enabled': false },
  'node_repl-off-nested': { mcp_servers: { node_repl: { enabled: false } } },
  // cua_repl 来自插件、不在 config.toml 的 mcp_servers 里；zzz 根本不存在。两条都是「只有 enabled、没有传输」。
  'cua_repl-off': { 'mcp_servers.cua_repl.enabled': false },
  'unknown-server-off': { 'mcp_servers.zzz_not_configured.enabled': false },
  // 混用点路径与嵌套对象（上一版探针踩到：点路径那一条被悄悄丢掉）。
  'mixed-forms': { 'mcp_servers.node_repl.enabled': false, ...mcp('/mcp/s-mixed') },
  'all-off-nested-with-probe': {
    plugins: Object.fromEntries(BUNDLED.map((id) => [`${id}@openai-bundled`, { enabled: false }])),
    mcp_servers: { node_repl: { enabled: false }, [NAME]: { url: probe.url('/mcp/s-alloff') } },
  },
  // 点路径里插件名不加引号（ChatGPT 桌面应用自己启动 app-server 时 -c 用的就是这种写法）。
  'plugins-off-dotted-bare': Object.fromEntries(
    BUNDLED.map((id) => [`plugins.${id}@openai-bundled.enabled`, false]),
  ),
  // 带引号的点路径与另一条点路径同发：上一版探针里后者被悄悄丢掉。
  'quoted-dotted-plus-node_repl': {
    'plugins."browser@openai-bundled".enabled': false,
    'mcp_servers.node_repl.enabled': false,
  },
  // 首个线程时技能清单还没加载全；拿它和最后一个无配置线程比，区分「时间造成的差异」。
  'baseline-late': {},
  'all-off-dotted-with-probe': {
    'mcp_servers.node_repl.enabled': false,
    [`mcp_servers.${NAME}.url`]: probe.url('/mcp/s-alloff-dotted'),
  },
};

/** 技能清单（开发者消息里的 `- 名字: 描述` 行）与「browser」一词在全部输入里出现的次数。 */
function promptFingerprint(body) {
  const texts = (Array.isArray(body?.input) ? body.input : []).flatMap((item) =>
    (item.content ?? []).map((part) => part.text ?? ''),
  );
  const skills = texts.find((text) => text.startsWith('<skills_instructions>')) ?? '';
  const listed = skills.split('### Available skills')[1] ?? '';
  return {
    skills: listed
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => `skill:${line.slice(2).split(': ')[0]}`),
    browserMentions: JSON.stringify(body?.input ?? '').split(/browser/iu).length - 1,
  };
}

/** exec 的输出里抠出 ALL_TOOLS 的名字，前缀 `exec.tools.` 以区别于直接下发的工具。 */
function nestedNames(output) {
  const text = String(output ?? '');
  const start = text.indexOf('[');
  if (start < 0) {
    return output === undefined ? [] : [`<exec 输出无法解析：${text.slice(0, 200)}>`];
  }
  return JSON.parse(text.slice(start)).map((name) => `exec.tools.${name}`);
}

const wanted = process.argv.slice(2);
const names = wanted.length === 0 ? Object.keys(SCENARIOS) : wanted;
const codex = new Codex('codex-02-rpc', {
  env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' },
});
const results = {};

try {
  await codex.initialize();
  for (const name of names) {
    const before = spy.requests.length;
    let threadId;
    try {
      const started = await codex.request('thread/start', {
        cwd: process.cwd(),
        sandbox: 'read-only',
        approvalPolicy: 'never',
        ephemeral: true,
        // `场景名#序号` 可以把同一个场景重复跑几遍（看结果是否稳定）。
        config: { ...spy.config(), ...SCENARIOS[name.split('#')[0]] },
      });
      threadId = started.thread.id;
    } catch (error) {
      results[name] = { threadStartError: error.message };
      continue;
    }
    const { done } = await codex.turn(threadId, 'hi', 60000);
    const request = spy.requests.slice(before).find((r) => r.http === 'POST');
    const startup = codex.notifications
      .filter(
        (m) => m.method === 'mcpServer/startupStatus/updated' && m.params.threadId === threadId,
      )
      .map((m) => `${m.params.name}:${m.params.status}`);
    results[name] = {
      turn: done?.params.turn.status ?? '超时',
      error: done?.params.turn.error?.message,
      model: request?.body?.model,
      tools: [
        ...toolNames(request?.body),
        ...nestedNames(nested.pop()),
        ...promptFingerprint(request?.body).skills,
      ],
      browserMentions: promptFingerprint(request?.body).browserMentions,
      mcpStartup: [...new Set(startup)].filter((s) => !s.endsWith(':starting')),
      probeRaw: (request?.body?.tools ?? []).filter((t) => JSON.stringify(t).includes('probe')),
      alive: codex.child.exitCode === null,
    };
  }
  const base = results.baseline?.tools;
  for (const [name, result] of Object.entries(results)) {
    show(`场景 ${name}`, {
      ...result,
      tools: `${String(result.tools?.length)} 个`,
      ...(base && result.tools
        ? {
            removed: base.filter((t) => !result.tools.includes(t)),
            added: result.tools.filter((t) => !base.includes(t)),
          }
        : {}),
    });
  }
  if (base) {
    show('baseline 工具清单', base);
  }
  show(`${NAME} 启动状态`, mcpStartup(codex, NAME));
  show(
    '配置告警',
    codex.notifications
      .filter((m) => ['configWarning', 'warning', 'error'].includes(m.method))
      .map((m) => m.params),
  );
} finally {
  show('退出', await codex.stop());
  await probe.close();
  await spy.close();
  if (codex.stderr.trim()) {
    show('stderr 末尾', codex.stderr.slice(-1200));
  }
}
