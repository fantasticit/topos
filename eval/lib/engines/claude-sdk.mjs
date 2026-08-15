/**
 * 对照臂：Claude Agent SDK 这一条 harness。
 *
 * ## 它在这份评测里代表什么
 *
 * 代表**另一种 harness 结构**——一个自带庞大系统提示词、自带工具集与纪律的编排层。
 * 它与 Topos 打**同一个主机、同一个模型**，只是方言不同（Anthropic 方言，`/anthropic`）；
 * 方言差异是结构性的（这个 SDK 不会说 OpenAI 方言），一致性断言因此落在主机与模型上。
 *
 * ## 三处刻意的隔离
 *
 * 1. `settingSources: []`——不吃仓库或用户级的任何设置。不隔离的话，本机
 *    `~/.claude/skills/` 里的技能会被发现并挂进去，那次跑分测的就不是这个 harness，
 *    是"这台机器上恰好装了什么"。
 * 2. `CLAUDE_CONFIG_DIR` 指向本次运行的私有目录——同理，且顺带保证两次运行互不可见。
 * 3. `allowedTools` 显式点名，与 Topos 那边的工具面尽量对齐。不点名的话，
 *    多出来的联网工具会让"同一批任务"在两条引擎上根本不是同一批任务。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * SDK 的落点。
 *
 * 它装在 `apps/backend` 的依赖树里（那是本仓库现有的用法），本目录只是把它
 * **领域无关地**驱动一次。找不到就整条臂缺席，并说清楚缺的是什么——
 * 静默跳过会让报告上少一列，而少的那一列看起来和"跑了但没数据"一模一样。
 */
const SDK_PATH = path.resolve(
  HERE,
  '../../../apps/backend/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs',
);

export function claudeSdkAvailable() {
  return fs.existsSync(SDK_PATH);
}

/** 与 Topos 内置工具面对齐的那一组。多一个联网工具，两边就不再是同一道题。 */
const ALLOWED_TOOLS = ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'];

export async function runClaudeSdk({ prompt, workspace, endpoint, maxTurns, timeoutMs }) {
  const { query } = await import(SDK_PATH);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const messages = [];
  let failure;
  try {
    const stream = query({
      prompt,
      options: {
        cwd: workspace.files,
        model: endpoint.model,
        maxTurns,
        permissionMode: 'bypassPermissions',
        allowedTools: ALLOWED_TOOLS,
        settingSources: [],
        abortController: controller,
        env: childEnv(workspace, endpoint),
      },
    });
    for await (const message of stream) {
      messages.push(message);
    }
  } catch (err) {
    failure = err?.message ?? String(err);
  } finally {
    clearTimeout(timer);
  }
  return { messages, timedOut, failure };
}

/**
 * 子进程环境。
 *
 * **从一张干净的表开始**而不是 `...process.env`：父进程里可能有 `ANTHROPIC_*` 之外的
 * 一堆凭证与代理设置，带过去等于让这一臂在一个我们没描述过的环境里跑。
 * `PATH` / `HOME` 之类必须留——SDK 要 spawn 自己的可执行文件。
 */
function childEnv(workspace, endpoint) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    SHELL: process.env.SHELL,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
    ANTHROPIC_BASE_URL: endpoint.baseUrl,
    ANTHROPIC_API_KEY: endpoint.apiKey,
    ANTHROPIC_MODEL: endpoint.model,
    CLAUDE_CONFIG_DIR: path.join(workspace.root, 'claude-config'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_ERROR_REPORTING: '1',
  };
}
