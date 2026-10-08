/**
 * 诊断页的**第四段：对话任务观测回放**（`topos-observability` §10）。
 *
 * 用户要的是"一眼看出这次对话都干了什么"，所以主分组是**运行**，工具调用挂在
 * 发起它的那条助手消息下面。这一份用例守四件事：
 *
 *  1. **选会话不等于回放**——列出来是便宜的，回放一条要读一整份日志。
 *  2. **缺席不是零**（design D8）——没记账的运行，那一栏整个不出现。
 *  3. **两种失配都看得见**——调了没结果的调用、配不上调用的结果，各有各的形态；
 *     它们正是排障时最要紧的东西，任何一边被吞掉都等于这一页白做。
 *  4. **码不进正文**——`kind` / `outcome` / `code` 一律只进 `data-*`。
 *
 * 断言一律落在 `data-*` 与条数上；要认措辞时**从措辞表里取**，不在这里抄一份。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { RUN_INSPECT_ISSUE_LABELS } from '@/features/diagnostics/model/run-inspect-labels.js';
import {
  REPLAY_ENTRY_LABELS,
  TOOL_ERROR_LABELS,
  TOOL_PENDING_LABEL,
} from '@/features/diagnostics/model/session-replay-view.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

const FACTS = {
  endpoint: {
    configured: true,
    missing: [],
    reachable: true,
    detail: '端点应答正常',
    sources: {
      userId: 'default',
      workspaceId: 'file',
      baseUrl: 'file',
      apiKey: 'file',
      model: 'file',
    },
  },
  sandbox: {
    available: true,
    backend: 'seatbelt',
    enforcement: 'full',
    required: 'partial',
    detail: '沙箱可用',
  },
  diagnostics: [],
  sandboxRemedy: '（这台机器上该装什么，由宿主按平台说了算）',
};

const SESSIONS = [
  { sessionId: '1a46d36c', workspaceId: 'ws1', phase: 'idle' },
  { sessionId: '9f01aa22', workspaceId: 'ws1', phase: 'idle' },
];

const READY = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
  'doctor.check': FACTS,
  'session.list': SESSIONS,
};

/** 一次跑完了、有记账的运行：条目齐全，工具调用挂在助手那一条下面。 */
const FULL_RUN = {
  runId: 'r1',
  model: 'm1',
  status: 'error',
  steps: 2,
  errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
  turns: 2,
  tokens: {
    runs: 1,
    inputTokens: 1_000,
    outputTokens: 200,
    cacheReadTokens: 40,
    cacheWriteTokens: 0,
  },
  durationMs: 10_600,
  warnings: [],
  entries: [
    { kind: 'system-prompt', seq: 1, text: 'x'.repeat(4_102) },
    // owner 解释得出来的扩展事件（硬切 C4 之后工作项注入也走这一档，回放里不再有专门的种类）。
    {
      kind: 'presented',
      seq: 2,
      eventType: 'extension',
      extType: 'plugin.fixture~ledger.injected',
      owner: 'fixture~ledger',
      display: { title: '记着这件事' },
    },
    { kind: 'user', seq: 3, text: '调研万科发展始末', attachments: 0 },
    {
      kind: 'assistant',
      seq: 4,
      text: '我先查一下已有的记忆、产物',
      toolCalls: [
        { callId: 'c1', name: 'memory_search', seq: 4, outcome: 'ok', outputChars: 312 },
        { callId: 'c2', name: 'Glob', seq: 4, outcome: 'error', code: 'search-failed' },
        // 调了没结果：运行被掐在中途，或者进程崩了。**它必须看得见。**
        { callId: 'c3', name: 'Bash', seq: 4, input: { command: 'ls' } },
      ],
    },
    // 配不上任何调用的结果，另成一条。**两边都要看得见**，这是排障最要紧的形态。
    {
      kind: 'orphan-tool-result',
      seq: 5,
      callId: 'c9',
      name: 'Write',
      outcome: 'error',
      code: 'write-failed',
      outputChars: 40,
    },
  ],
};

function replayOf(runs: readonly unknown[], events = 12): Record<string, unknown> {
  return { sessionId: '1a46d36c', workspaceId: 'ws1', replay: { events, runs } };
}

function renderApp(answers: Record<string, unknown>, calls: Call[] = []) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      if (method in answers) {
        const answer = answers[method];
        if (answer instanceof Error) {
          throw answer;
        }
        return answer;
      }
      return inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
  return host;
}

async function openDiagnostics(): Promise<void> {
  const button = await waitFor(() => {
    const found = document.querySelector('[data-settings-pane="diagnostics"]');
    if (found === null) {
      throw new Error('设置里没有「诊断」这一格');
    }
    return found as HTMLElement;
  });
  await userEvent.click(button);
}

async function pickSession(sessionId: string): Promise<void> {
  const row = await waitFor(() => {
    const found = document.querySelector(`[data-replay-session="${sessionId}"]`);
    if (found === null) {
      throw new Error(`回放那一段里没有会话 ${sessionId}`);
    }
    return found as HTMLElement;
  });
  await userEvent.click(row);
}

async function waitForRuns(): Promise<void> {
  await waitFor(() => {
    if (document.querySelector('[data-replay-run]') === null) {
      throw new Error('回放还没摆出来');
    }
  });
}

function metric(name: string): string | null {
  return (
    document.querySelector(`[data-replay-metric="${name}"]`)?.getAttribute('data-value') ?? null
  );
}

describe('诊断页的对话回放', () => {
  /**
   * **列出来不等于回放。**
   *
   * `session.list` 是便宜的（宿主扫一遍盘上的目录），而回放一条要把整份日志读上来
   * 并折叠一遍。为了给列表凑一个标题就把每条都回放一遍，等于在用户表达任何兴趣
   * 之前先付掉全部代价——一台跑了半年的机器上那是几十份日志。
   */
  it('会话先列出来，没点之前一次回放都不发', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);

    await openDiagnostics();

    await waitFor(() => {
      expect(document.querySelectorAll('[data-replay-session]')).toHaveLength(SESSIONS.length);
    });
    expect(calls.filter((one) => one.method === 'session.replay')).toHaveLength(0);
  });

  /**
   * 点一条才回放，**并且带上工作区**：靠宿主"记着的当前工作区"推断等于把顺序
   * 当成状态——用户快速切两下，这一问可能落在另一个空间上。
   */
  it('点一条会话才发回放，带上会话与工作区', async () => {
    const calls: Call[] = [];
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) }, calls);

    await openDiagnostics();
    await pickSession('1a46d36c');

    await waitFor(() => {
      expect(calls.filter((one) => one.method === 'session.replay').at(-1)?.params).toEqual({
        sessionId: '1a46d36c',
        workspaceId: 'ws1',
      });
    });
  });

  /**
   * **主分组是运行**，条目挂在运行下面，工具调用挂在发起它的那条助手消息下面。
   * 这三层要各自数得出来——层级塌成一列的话，"哪次调用是哪句话引出来的"就没了。
   */
  it('运行为主分组，条目与工具调用各挂各的层级', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN, { ...FULL_RUN, runId: 'r2' }]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    expect(document.querySelectorAll('[data-replay-run]')).toHaveLength(2);
    // 默认只摊开最近那一次：两次运行的条目全摊开会把这一段撑成一条长带。
    const opened = document.querySelectorAll('[data-replay-run][data-open="true"]');
    expect(opened).toHaveLength(1);
    expect(opened[0]?.getAttribute('data-run-id')).toBe('r2');
    // 摊开的那一次里，五条条目都在，三次工具调用挂在助手那一条下面。
    expect(opened[0]?.querySelectorAll('[data-replay-entry]')).toHaveLength(5);
    expect(
      opened[0]?.querySelectorAll('[data-replay-entry][data-kind="assistant"] [data-replay-tool]'),
    ).toHaveLength(3);
  });

  /**
   * **两种失配都看得见。**
   *
   * 调了没结果 → 那次调用挂着 `pending`；配不上调用的结果 → 单独一条条目。
   * 任何一边被吞掉，"这次运行死在哪儿"就再也读不出来了。
   */
  it('调了没结果的调用与没主的结果，两边都摆出来', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    const outcomes = [...document.querySelectorAll('[data-replay-tool]')].map((node) => [
      node.getAttribute('data-name'),
      node.getAttribute('data-outcome'),
    ]);
    expect(outcomes).toEqual([
      ['memory_search', 'ok'],
      ['Glob', 'error'],
      ['Bash', 'pending'],
    ]);
    // 没结果那一档说的是"没等到结果"，不是"出错"——合成一档就读不出死在哪儿了。
    expect(
      document.querySelector('[data-replay-tool][data-outcome="pending"]')?.textContent,
    ).toContain(TOOL_PENDING_LABEL);
    const orphan = document.querySelector('[data-replay-entry][data-kind="orphan-tool-result"]');
    expect(orphan?.getAttribute('data-seq')).toBe('5');
  });

  /**
   * **三种码一个都不进正文**（design D6）。
   *
   * 上一轮刚为「英文码拼进中文句子」返工过：`kind` 是 `orphan-tool-result`、
   * `outcome` 是 `error`、`code` 是 `write-failed`，而用户读到的必须全是中文。
   * 码留在 `data-*` 上给机器读。
   */
  it('档位、结果、错误码一律说中文，码只留给机器读', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    const orphan = document.querySelector('[data-replay-entry][data-kind="orphan-tool-result"]');
    const text = orphan?.textContent ?? '';
    // 说法取自措辞表，不在这里另抄一份。
    expect(text).toContain(REPLAY_ENTRY_LABELS['orphan-tool-result']);
    expect(text).toContain(TOOL_ERROR_LABELS['write-failed']);
    expect(text).not.toContain('orphan-tool-result');
    expect(text).not.toContain('write-failed');
    // 失败的工具调用同一条：屏幕上是中文，码在 `data-tool-code` 上。
    const failed = document.querySelector('[data-replay-tool][data-outcome="error"]');
    expect(failed?.getAttribute('data-tool-code')).toBe('search-failed');
    expect(failed?.textContent).not.toContain('search-failed');
  });

  /**
   * **D8**：没记账的运行，token 那一栏**整个不出现**。
   * 摆一个 0 是在断言"一个 token 都没烧"，而事实是"当时没记下来"。
   */
  it('没记账的运行不摆 token 与耗时，记了账才摆', async () => {
    renderApp({
      ...READY,
      'session.replay': replayOf([
        { runId: 'r0', turns: 1, warnings: [], entries: [], status: 'ok' },
      ]),
    });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    expect([metric('tokens'), metric('duration'), metric('turns')]).toEqual([null, null, '1']);
  });

  it('记了账的运行把 token 与耗时都摆出来', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    expect([metric('tokens'), metric('duration'), metric('steps')]).toEqual(['1240', '10600', '2']);
  });

  /**
   * **长入参截了就得承认截过。**
   *
   * 一次 `Write` 调用的入参能有上百 KB。偷偷截掉的话，用户以为自己读到的是全部，
   * 而排障恰恰要看被截掉的那一半在不在。
   */
  it('超长入参展开后标出被截过，并说得出原本多长', async () => {
    renderApp({
      ...READY,
      'session.replay': replayOf([
        {
          ...FULL_RUN,
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              toolCalls: [
                {
                  callId: 'cw',
                  name: 'Write',
                  seq: 1,
                  outcome: 'ok',
                  input: { path: 'a.txt', content: 'x'.repeat(120_000) },
                },
              ],
            },
          ],
        },
      ]),
    });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();
    await userEvent.click(document.querySelector('[data-replay-input="cw"]') as HTMLElement);

    const body = await waitFor(() => {
      const found = document.querySelector('[data-replay-input-body]');
      if (found === null) {
        throw new Error('入参没展开');
      }
      return found;
    });
    expect(body.getAttribute('data-input-truncated')).toBe('true');
    expect(Number(body.getAttribute('data-input-chars'))).toBeGreaterThan(120_000);
  });

  /**
   * **失败归因复用现成的那一份**：说法来自 `@topos/doctor`，与上面两段读的是同一句话。
   * 各写一份的下场是同一台机器上两处给出不同结论，而那种分叉不会有人发现。
   */
  it('停掉的运行带着根因与下一步，用的是同一份归因', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    const run = document.querySelector('[data-replay-run][data-open="true"]');
    // 这一段的工具码都不属于 never-ran 家族，所以归因只到得了笼统那一档——**如实说**。
    expect(run?.getAttribute('data-run-cause')).toBe('tool-execution-impossible');
    expect(run?.querySelectorAll('[data-remedy-step]').length).toBeGreaterThan(0);
  });

  /**
   * **段内的工具错误码真的喂给了归因。**
   *
   * 这一条与上一条只差一个工具码：`sandbox-unavailable` 属于 never-ran 家族，于是
   * 「有工具没能执行」细化成了「本机没有沙箱后端」，而那一档的下一步必须接上宿主按
   * 平台给的那段话。归因这一侧只传一个空数组的话，两条测试会得到同一个笼统结论，
   * 而屏幕上那句话看着毫无破绽。
   */
  it('段内的工具错误码把根因细化，并接上宿主给的平台说明', async () => {
    renderApp({
      ...READY,
      'session.replay': replayOf([
        {
          ...FULL_RUN,
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              toolCalls: [
                {
                  callId: 'cb',
                  name: 'Bash',
                  seq: 1,
                  outcome: 'error',
                  code: 'sandbox-unavailable',
                },
              ],
            },
          ],
        },
      ]),
    });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    expect(
      document.querySelector('[data-replay-run][data-open="true"]')?.getAttribute('data-run-cause'),
    ).toBe('sandbox-unavailable');
    // 判据是**宿主给的那段原样出现在下一步里**，不是这里另写一份措辞。
    await waitFor(() => {
      expect(
        [
          ...(document
            .querySelector('[data-replay-run][data-open="true"]')
            ?.querySelectorAll('[data-remedy-step]') ?? []),
        ].map((node) => node.textContent),
      ).toContain(FACTS.sandboxRemedy);
    });
  });

  /** 归属推断的告警**共用 inspect 那张登记表**，一个字都不新写。 */
  it('归属告警说中文，说法取自 inspect 那张登记表', async () => {
    renderApp({
      ...READY,
      'session.replay': replayOf([
        { ...FULL_RUN, warnings: [{ issue: 'overlapping', seq: 12, otherRunId: 'r9' }] },
      ]),
    });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    const warning = document.querySelector('[data-run-warning="overlapping"]');
    expect(warning?.textContent).toContain(RUN_INSPECT_ISSUE_LABELS.overlapping);
    expect(warning?.textContent).toContain('r9');
  });

  /**
   * **标题只能从第一条用户条目取**：`HostSession` 上没有这个字段，而会话标识是
   * 一串 uuid。回放过一次之后把它填回列表那一行——回头再看时那一行才认得出来。
   */
  it('回放过的会话，标题填回列表那一行', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN]) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    await waitFor(() => {
      const row = document.querySelector('[data-replay-session="1a46d36c"]');
      expect(row?.getAttribute('data-title')).toBe('调研万科发展始末');
    });
    // 没回放过的那条**不编一个标题**：编出来的和真的在屏幕上分不开。
    expect(
      document.querySelector('[data-replay-session="9f01aa22"]')?.getAttribute('data-title'),
    ).toBe('');
  });

  /** 回放读不出来时**要说出来**，而不是停在一个空白面板上。 */
  it('回放读不出来时说得出话', async () => {
    renderApp({ ...READY, 'session.replay': new Error('这条会话的日志读不出来。') });

    await openDiagnostics();
    await pickSession('1a46d36c');

    await waitFor(() => {
      expect(document.querySelector('[data-replay-error]')).not.toBeNull();
    });
  });

  /**
   * **对账口要摆出来**：分块是一个划分不是一次过滤，少了记录的日志与完整的日志
   * 在界面上长得一模一样。`events` 是唯一能拿去核的那个数字。
   */
  it('把日志条数与运行次数摆出来当对账口', async () => {
    renderApp({ ...READY, 'session.replay': replayOf([FULL_RUN], 12) });

    await openDiagnostics();
    await pickSession('1a46d36c');
    await waitForRuns();

    const tally = document.querySelector('[data-replay-tally]');
    expect([tally?.getAttribute('data-events'), tally?.getAttribute('data-runs')]).toEqual([
      '12',
      '1',
    ]);
  });
});
