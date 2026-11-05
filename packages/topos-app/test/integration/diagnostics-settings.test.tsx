/**
 * 设置里的**诊断页**（`topos-observability` §10）。
 *
 * 三件事各有判据：三项探测显示得出来、失败的运行给得出归因与下一步、点进去看得到
 * 那一次到底干了什么。**没有一条断言文案**——归因认的是码，措辞随时会改。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { VERDICT_LABELS } from '@topos/doctor';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { RUN_INSPECT_ISSUE_LABELS } from '@/features/diagnostics/model/run-inspect-labels.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

/**
 * 宿主按平台给的那段话。**用例里造一个自己的串**，而不是抄 `sandboxRemedyOf` 的正文：
 * 判据是"宿主给的那段原样出现在下一步里"，抄一份正文进来就成了第二份措辞。
 */
const SANDBOX_REMEDY = '（这台机器上该装什么，由宿主按平台说了算）';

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
    available: false,
    backend: undefined,
    enforcement: undefined,
    required: 'partial',
    detail: '本主机上没有可用的沙箱后端',
  },
  diagnostics: [{ title: '扩展能力', status: 'ok', detail: '列到 2 个' }],
  sandboxRemedy: SANDBOX_REMEDY,
};

const READY = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
  'doctor.check': FACTS,
};

function detailOf(patch: Record<string, unknown>): Record<string, unknown> {
  return { runId: 'r1', turns: 2, toolCalls: [], children: [], warnings: [], ...patch };
}

function renderApp(answers: Record<string, unknown>, calls: Call[] = []) {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      return method in answers ? answers[method] : inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
  return host;
}

/** 让台账里有一次失败的运行：帧流是界面唯一知道运行标识的地方。 */
function emitFailedRun(
  host: ReturnType<typeof createFakeHost>,
  errorCode: string,
  runId = 'r1',
  ts = 1,
): void {
  host.emit({
    type: 'frame',
    sessionId: 's1',
    frame: {
      v: 2,
      runId,
      seq: 1,
      ts,
      kind: 'event',
      event: {
        type: 'run.finished',
        status: 'error',
        usage: {},
        error: { code: errorCode, message: '停了' },
      },
    },
  } as never);
}

/** 被掐掉的运行。**谁掐的**是这一档唯一有信息量的字段，归因的下一步直指它。 */
function emitInterruptedRun(host: ReturnType<typeof createFakeHost>, by: string): void {
  host.emit({
    type: 'frame',
    sessionId: 's1',
    frame: {
      v: 2,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: { type: 'run.finished', status: 'interrupted', usage: {}, interruptedBy: by },
    },
  } as never);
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

function probeState(name: string): string | null {
  return document.querySelector(`[data-doctor-probe="${name}"]`)?.getAttribute('data-ok') ?? null;
}

function metric(name: string): string | null {
  return document.querySelector(`[data-run-metric="${name}"]`)?.getAttribute('data-value') ?? null;
}

describe('设置里的诊断页', () => {
  it('三项探测各自给出结论', async () => {
    renderApp(READY);

    await openDiagnostics();

    await waitFor(() => {
      expect([probeState('endpoint'), probeState('sandbox'), probeState('plugin-0')]).toEqual([
        'true',
        'false',
        'true',
      ]);
    });
    expect(
      document.querySelector('[data-doctor-verdict]')?.getAttribute('data-doctor-verdict'),
    ).toBe('sandbox-unavailable');
  });

  /**
   * 端点探针只问「网络链路是否有响应」：服务根路径回 404 仍然证明链路可达。
   * 成功卡若把这个协议细节原样摆出来，就会同时出现绿勾与错误码；失败详情则仍须保留。
   */
  it('端点可达时展示检测边界与配置来源，不展示原始协议详情', async () => {
    renderApp({
      ...READY,
      'doctor.check': {
        ...FACTS,
        endpoint: { ...FACTS.endpoint, detail: 'HTTP 404' },
      },
    });

    await openDiagnostics();

    const endpoint = await waitFor(() => {
      const found = document.querySelector('[data-doctor-probe="endpoint"]');
      if (found === null) {
        throw new Error('模型端点探测结果尚未出现');
      }
      return found;
    });
    expect(endpoint.querySelector('[data-endpoint-scope]')).not.toBeNull();
    expect(endpoint.querySelectorAll('[data-endpoint-source]')).toHaveLength(3);
    expect(endpoint.querySelector('[data-endpoint-raw-detail]')).toBeNull();
  });

  it('端点不可达时保留原始失败详情', async () => {
    renderApp({
      ...READY,
      'doctor.check': {
        ...FACTS,
        endpoint: { ...FACTS.endpoint, reachable: false, detail: 'connection refused' },
      },
    });

    await openDiagnostics();

    await waitFor(() => {
      expect(
        document.querySelector('[data-doctor-probe="endpoint"] [data-endpoint-raw-detail]'),
      ).not.toBeNull();
    });
  });

  /**
   * **三态的第三态要真的到得了。**
   *
   * 端点没配全时一个请求都不发，那时连通性是"没问过"——显示成失败会让用户去查一个
   * 根本没发生过的请求。把它折成 `false` 的写法会让"没问过"这一档在产线里永远到
   * 不了，而屏幕上那个红叉看着毫无破绽。
   */
  it('端点没配全时连通性是"没问过"，不是失败', async () => {
    renderApp({
      ...READY,
      'doctor.check': {
        ...FACTS,
        endpoint: {
          configured: false,
          missing: ['baseUrl', 'apiKey'],
          // 没配全就一个请求都不发，所以这一项是"没问过"而不是 false。
          reachable: undefined,
          detail: '端点没配全',
          sources: FACTS.endpoint.sources,
        },
      },
    });

    await openDiagnostics();

    await waitFor(() => {
      expect(probeState('endpoint')).toBe('unknown');
    });
    // 沙箱那一项照旧是实打实的失败：三态没有被一刀切成同一档。
    expect(probeState('sandbox')).toBe('false');
  });

  /**
   * **结论摆给用户看的那一份是中文**（design D6：判定在 doctor，措辞也在 doctor，
   * 但一个字都不该由这一层去编）。码留在 `data-*` 上给机器读——半句中文半句
   * 「sandbox-unavailable」的标题，正好把用户最需要看懂的那半句藏了起来。
   */
  it('自检标题上的结论是中文，那个码只留给机器读', async () => {
    renderApp(READY);

    await openDiagnostics();

    const heading = await waitFor(() => {
      const found = document.querySelector('[data-doctor-heading]');
      if (found === null || found.textContent === '环境自检') {
        throw new Error('标题上还没有结论');
      }
      return found;
    });
    // 说法取自 doctor 的登记表，不在这里另抄一份。
    expect(heading.textContent).toContain(VERDICT_LABELS['sandbox-unavailable']);
    expect(heading.textContent).not.toContain('sandbox-unavailable');
  });

  it('「重新检测」真的再探一遍', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    await userEvent.click(document.querySelector('[data-doctor-recheck]') as HTMLElement);

    await waitFor(() => {
      expect(calls.filter((one) => one.method === 'doctor.check')).toHaveLength(2);
    });
  });

  /**
   * 失败的运行**带着根因与下一步**出现在清单里。清单只有运行错误码（工具码要
   * inspect 才拿得到），所以这一档给的是笼统那一条——**如实说认不出细节，不猜**。
   */
  it('失败的运行进清单，并给出根因与下一步', async () => {
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED');

    await waitFor(() => {
      const card = document.querySelector('[data-failure-group]');
      expect(card?.getAttribute('data-cause')).toBe('model-call-failed');
    });
    expect(
      document.querySelectorAll('[data-failure-group] [data-remedy-step]').length,
    ).toBeGreaterThan(0);
  });

  /**
   * **同一件事发生三次，屏幕上是一条带次数的记录，不是三张一模一样的卡片。**
   *
   * 这是这一页此前最刺眼的毛病：三条 `ECONNRESET` 各把整段归因与整串下一步抄一遍，
   * 占满整屏——既淹没了别的失败类型，也让人以为出了三种不同的问题。
   *
   * 判据落在**聚合后的条数**上：一组、三次、措辞一份。
   */
  it('同一个错误码连炸三次只出一条记录，措辞不重复', async () => {
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'ECONNRESET', 'r1', 1_000);
    emitFailedRun(host, 'ECONNRESET', 'r2', 2_000);
    emitFailedRun(host, 'ECONNRESET', 'r3', 3_000);

    await waitFor(() => {
      expect(document.querySelector('[data-failure-group]')?.getAttribute('data-count')).toBe('3');
    });
    expect(document.querySelectorAll('[data-failure-group]')).toHaveLength(1);
    // 措辞整组一份：一次一份的话这里会是 3。
    expect(document.querySelectorAll('[data-failure-group] [data-advice]')).toHaveLength(1);
    // 段标题右端那个数把两件事分开说：一共几次、分几类。
    const tally = document.querySelector('[data-failure-tally]');
    expect([tally?.getAttribute('data-runs'), tally?.getAttribute('data-groups')]).toEqual([
      '3',
      '1',
    ]);
  });

  /**
   * 展开之后**各次的标识与时刻都在**：并组省掉的是重复的措辞，不是证据。
   * 每一次仍各有自己的 inspect 入口——用户要查的往往是其中某一次。
   */
  it('展开一组之后，各次的标识、时刻与入口都在', async () => {
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'ECONNRESET', 'r1', 1_000);
    emitFailedRun(host, 'ECONNRESET', 'r2', 2_000);

    const toggle = await waitFor(() => {
      const found = document.querySelector('[data-failure-group] [aria-expanded]');
      if (found === null) {
        throw new Error('组上没有展开的入口');
      }
      return found as HTMLElement;
    });
    // 两次以上默认收起：整屏措辞正是要治的那个毛病。
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);

    await waitFor(() => {
      expect(
        [...document.querySelectorAll('[data-failed-run]')].map((node) =>
          node.getAttribute('data-run-id'),
        ),
      ).toEqual(['r2', 'r1']);
    });
    // 时刻真的落到屏幕上：没有它，「连着炸三次」与「三天里各炸一次」分不开。
    expect(
      [...document.querySelectorAll('[data-run-at]')].map((node) =>
        node.getAttribute('data-run-at'),
      ),
    ).toEqual(['2000', '1000']);
    expect(document.querySelectorAll('[data-inspect-run]')).toHaveLength(2);
  });

  /**
   * **复制按钮拿的是完整标识**，屏幕上摆的是缩写。
   *
   * 用户对运行标识唯一的操作是"复制去报障"；缩到 8 位是为了让它别占掉半行，
   * 但复制出去必须一个字符不差——短的那个拿去问宿主必然扑空。
   */
  it('运行标识可复制，复制的是完整值', async () => {
    const full = '3fc345bf-4181-4242-8eb0-11a32e1fe342';
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED', full, 5_000);

    const chip = await waitFor(() => {
      const found = document.querySelector('[data-failed-run] [data-copy-run-id]');
      if (found === null) {
        throw new Error('运行标识旁边没有复制入口');
      }
      return found;
    });
    expect(chip.getAttribute('data-copy-run-id')).toBe(full);
    // 屏幕上摆的必须比完整值短，否则这次缩写等于没做。
    expect((chip.textContent ?? '').length).toBeLessThan(full.length);
  });

  /**
   * **不同的失败类型不许并组**：并了的话，屏幕上少的那一条正是"还出了另一种问题"
   * 这个事实，而剩下那张卡看起来毫无破绽。
   */
  it('不同错误码的失败各占一组', async () => {
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'ECONNRESET', 'r1', 1_000);
    emitFailedRun(host, 'MODEL_CALL_FAILED', 'r2', 2_000);

    await waitFor(() => {
      expect(
        [...document.querySelectorAll('[data-failure-group]')].map((node) =>
          node.getAttribute('data-error-code'),
        ),
      ).toEqual(['MODEL_CALL_FAILED', 'ECONNRESET']);
    });
  });

  /**
   * **「是谁掐的」必须落到屏幕上。**
   *
   * 归因那一档的下一步原话是「不是你掐的，就去看是谁掐的——那个标识跟在这条归因里」，
   * 而这个值一路从帧流带到 `FailureAdvice` 却没有任何一处渲染，用户照着那句话找，
   * 屏幕上什么都没有。
   */
  it('被掐掉的运行说得出是谁掐的', async () => {
    const by = '这条会话被归档了';
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitInterruptedRun(host, by);

    const card = await waitFor(() => {
      const found = document.querySelector('[data-failure-group]');
      if (found === null) {
        throw new Error('被掐掉的运行没进清单');
      }
      return found;
    });
    expect(card.getAttribute('data-cause')).toBe('interrupted');
    // 判据是**宿主给的那句话原样出现**，不是这里另写一份措辞。
    expect(card.querySelector('[data-interrupted-by]')?.textContent).toContain(by);
  });

  /** 明细那一侧同一条：点进去之后"是谁掐的"照样得在。 */
  it('运行明细里也说得出是谁掐的', async () => {
    const by = '用户手动停止';
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({ status: 'interrupted', interruptedBy: by }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitInterruptedRun(host, by);
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    const detail = await waitFor(() => {
      const found = document.querySelector('[data-run-detail]');
      if (found === null) {
        throw new Error('明细没渲染出来');
      }
      return found;
    });
    expect(detail.querySelector('[data-interrupted-by]')?.textContent).toContain(by);
  });

  it('好好收场的运行不进清单', async () => {
    const host = renderApp(READY);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    host.emit({
      type: 'frame',
      sessionId: 's1',
      frame: {
        v: 2,
        runId: 'r9',
        seq: 1,
        ts: 1,
        kind: 'event',
        event: { type: 'run.finished', status: 'ok', usage: {} },
      },
    } as never);

    await waitFor(() => {
      expect(document.querySelector('[data-run-id="r9"]')).toBeNull();
    });
  });

  /**
   * **§10.3**：点进去看得到工具调用序列、轮次与 token。
   * **§10.4 / D4**：`自己烧的` 与 `含派出去的` 两个数字**都在**——只给后者的话，
   * "这一轮我自己没干什么、全是派生运行在跑"这个判断就做不出来。
   */
  it('点进一次失败的运行，看得到轮次、工具序列与两个 token 数字', async () => {
    const calls: Call[] = [];
    const host = renderApp(
      {
        ...READY,
        'run.inspect': detailOf({
          model: 'm1',
          status: 'error',
          steps: 3,
          errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
          ownTokens: {
            runs: 1,
            inputTokens: 300,
            outputTokens: 100,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          totalTokens: {
            runs: 4,
            inputTokens: 9_000,
            outputTokens: 1_000,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          toolCalls: [
            { callId: 'c1', name: 'Bash', seq: 2, outcome: 'error', code: 'launch-failed' },
            { callId: 'c2', name: 'Read', seq: 3, outcome: 'ok' },
          ],
        }),
      },
      calls,
    );

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'TOOL_EXECUTION_IMPOSSIBLE');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-run-detail]')).not.toBeNull();
    });
    // 两个数字**分开**给，差额就是派出去的那部分。合并成一个的话这一条必红。
    expect([metric('own-tokens'), metric('total-tokens'), metric('delegated-tokens')]).toEqual([
      '400',
      '10000',
      '9600',
    ]);
    expect([metric('turns'), metric('steps'), metric('tool-calls')]).toEqual(['2', '3', '2']);
    expect(
      [...document.querySelectorAll('[data-run-tool]')].map((node) =>
        node.getAttribute('data-tool-name'),
      ),
    ).toEqual(['Bash', 'Read']);
    // inspect 要带上会话与工作区：靠宿主"记着的当前工作区"推断等于把顺序当成状态。
    expect(calls.filter((one) => one.method === 'run.inspect').at(-1)?.params).toEqual({
      sessionId: 's1',
      runId: 'r1',
      workspaceId: 'ws1',
    });
  });

  /**
   * **归属推断的告警也说中文**（design D6：措辞属于客户端，core 只给码）。
   *
   * 「日志第 12 条上归属推断遇到了 overlapping」这句话里，那个英文词恰恰是用户唯一
   * 需要看懂的部分。码留在 `data-run-warning` 上给机器读。
   */
  it('归属推断的告警说成中文，不把码拼进句子', async () => {
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({
        status: 'error',
        errorCode: 'MODEL_CALL_FAILED',
        warnings: [{ issue: 'overlapping', seq: 12, otherRunId: 'r9' }],
      }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    const warning = await waitFor(() => {
      const found = document.querySelector('[data-run-warning="overlapping"]');
      if (found === null) {
        throw new Error('明细里没有那条告警');
      }
      return found;
    });
    // 说法取自登记表，不在这里另抄一份；撞上的那个运行标识仍要在，它是跳回现场的线索。
    expect(warning.textContent).toContain(RUN_INSPECT_ISSUE_LABELS.overlapping);
    expect(warning.textContent).toContain('r9');
  });

  /**
   * **子会话缺记账时，那份日志的标识要说出来。**
   *
   * 这一档（`child-unsettled`）的意思是"合计只是个下界"，而现场在**另一份会话日志**里
   * ——父日志里根本没有对应的那一条。不把 `sessionId` 摆出来的话，用户读到"有一份
   * 没记账"却无从去看是哪一份。
   */
  it('子会话缺记账的告警说得出是哪一份日志', async () => {
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({
        status: 'error',
        errorCode: 'MODEL_CALL_FAILED',
        warnings: [{ issue: 'child-unsettled', seq: 3, sessionId: 'sub-7' }],
      }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    const warning = await waitFor(() => {
      const found = document.querySelector('[data-run-warning="child-unsettled"]');
      if (found === null) {
        throw new Error('明细里没有那条告警');
      }
      return found;
    });
    expect(warning.textContent).toContain(RUN_INSPECT_ISSUE_LABELS['child-unsettled']);
    expect(warning.textContent).toContain('sub-7');
  });

  /**
   * **排行要真的摆在屏幕上**（Wire）。
   *
   * 一次运行调上几十次工具时，那份序列滚起来答不出"到底哪个用得最多"，而它是排障时
   * 第一个要问的。算了一份排行却没有任何一处渲染，等于每次 inspect 都白排一次序。
   */
  it('工具排行摆在明细里，按次数降序', async () => {
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({
        status: 'error',
        errorCode: 'MODEL_CALL_FAILED',
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 2, outcome: 'ok' },
          { callId: 'c2', name: 'Read', seq: 3, outcome: 'ok' },
          { callId: 'c3', name: 'Bash', seq: 4, outcome: 'ok' },
        ],
      }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-run-detail]')).not.toBeNull();
    });
    const rank = [...document.querySelectorAll('[data-run-detail] [data-tool-rank]')].map(
      (node) => [node.getAttribute('data-name'), node.getAttribute('data-value')],
    );
    expect(rank).toEqual([
      ['Bash', '2'],
      ['Read', '1'],
    ]);
  });

  /**
   * **§10.2**：沙箱那一类的措辞**复用宿主的 `sandboxRemedyOf`，不重写**。
   *
   * 明细这一侧拿得到工具错误码，所以「有工具没能执行」细化成了「本机没有沙箱后端」
   * ——而那一档的下一步必须接上宿主按平台给的那段话，否则用户读到"沙箱没起来"
   * 却不知道这台机器上该装什么。
   */
  it('沙箱那一类把宿主给的平台说明原样接上去', async () => {
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({
        status: 'error',
        errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 2, outcome: 'error', code: 'sandbox-unavailable' },
        ],
      }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'TOOL_EXECUTION_IMPOSSIBLE');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    const card = await waitFor(() => {
      const found = document.querySelector('[data-run-cause]');
      if (found === null) {
        throw new Error('明细里没有归因');
      }
      return found;
    });
    expect(card.getAttribute('data-run-cause')).toBe('sandbox-unavailable');
    const steps = [...card.querySelectorAll('[data-remedy-step]')].map((node) => node.textContent);
    expect(steps).toContain(SANDBOX_REMEDY);
  });

  /**
   * **D8 的同一条**：没有记账的运行，两个 token 数字**整个不在**。
   * 摆一对 0 出来是在断言"没烧过"，而事实是"当时没记下来"。
   */
  it('没有记账的运行，两个 token 数字整个不出现', async () => {
    const host = renderApp({
      ...READY,
      'run.inspect': detailOf({ status: 'error', warnings: [{ issue: 'unsettled', seq: 4 }] }),
    });

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(host, 'MODEL_CALL_FAILED');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-run-detail]')).not.toBeNull();
    });
    expect([metric('own-tokens'), metric('total-tokens'), metric('turns')]).toEqual([
      null,
      null,
      '2',
    ]);
  });

  /** 日志里根本没有那次运行时**要说出来**，而不是停在一个空白面板上。 */
  it('宿主找不到那次运行时说得出话', async () => {
    const calls: Call[] = [];
    const hostFake = createFakeHost();
    const inner = hostFake.call.bind(hostFake);
    const bridge = {
      ...hostFake,
      async call(method: string, params?: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === 'run.inspect') {
          throw new Error('会话 s1 的日志里没有运行 r1。');
        }
        return method in READY ? READY[method as keyof typeof READY] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);

    await openDiagnostics();
    await waitFor(() => {
      expect(probeState('plugin-0')).toBe('true');
    });
    emitFailedRun(hostFake, 'MODEL_CALL_FAILED');
    await waitFor(() => {
      expect(document.querySelector('[data-inspect-run="r1"]')).not.toBeNull();
    });
    await userEvent.click(document.querySelector('[data-inspect-run="r1"]') as HTMLElement);

    await waitFor(() => {
      expect(document.querySelector('[data-inspect-error]')).not.toBeNull();
    });
  });

  /** 自检自己失败了也要说出来：一片空白与"三项全过"在屏幕上分不开。 */
  it('自检跑不起来时说得出话', async () => {
    const hostFake = createFakeHost();
    const inner = hostFake.call.bind(hostFake);
    const bridge = {
      ...hostFake,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'doctor.check') {
          throw new Error('宿主不认这个方法');
        }
        return method in READY ? READY[method as keyof typeof READY] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);

    await openDiagnostics();

    await waitFor(() => {
      expect(document.querySelector('[data-doctor-error]')).not.toBeNull();
    });
  });
});

it('端点失败时可从诊断直接进入模型设置', async () => {
  renderApp({
    ...READY,
    'doctor.check': {
      ...FACTS,
      endpoint: { ...FACTS.endpoint, reachable: false, detail: 'connection refused' },
    },
  });
  await openDiagnostics();
  const configure = await waitFor(() => {
    const found = document.querySelector('[data-endpoint-configure-models]');
    if (!(found instanceof HTMLElement)) {
      throw new Error('配置入口未出现');
    }
    return found;
  });
  await userEvent.setup().click(configure);
  await waitFor(() =>
    expect(
      document.querySelector('[data-settings-pane="model"]')?.getAttribute('data-active'),
    ).toBe('true'),
  );
});
