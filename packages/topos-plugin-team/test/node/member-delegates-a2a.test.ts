/**
 * **远程 A2A 成员的那条收结论的路**（`member-delegates.ts` 的 `rpc` / `settleRemoteTask`）。
 *
 * 守的几件事：
 *
 *  - 远程回的是任务而不是消息时按 `tasks/get` 轮询到终态；结论从正文、产出与状态消息三处收；
 *  - 终态是失败 / 取消 / 拒绝时当场失败并带上对方说的话，**不把一份失败当结论交回**；
 *  - 跟踪不了的任务（没有 id）、已完成却没有文本、HTTP 失败、JSON-RPC 错误都报出来；
 *  - 档案要求凭据而环境里没有时不发请求；没要求凭据时不带认证头；
 *  - 轮询途中被中断时立刻停下，不再发下一问。
 */
import { describe, expect, it, vi } from 'vitest';

import type { AgentProfile } from '@/agent-profile';
import { definedEnvironment, memberDelegateFor } from '@/node/member-delegates';

const CARD_URL = 'https://127.0.0.1/.well-known/agent-card.json';
const ENDPOINT = 'https://127.0.0.1/a2a';

function profileOf(bearerTokenEnv?: string): AgentProfile {
  return {
    id: 'remote',
    displayName: 'Remote',
    description: '远程',
    instructions: '执行',
    expert: 'remote',
    tools: [],
    writable: false,
    runtime: {
      kind: 'a2a',
      agentCardUrl: CARD_URL,
      ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
    },
  } as AgentProfile;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** 先回 Agent Card，再依次回给定的 JSON-RPC 应答（`Response` 原样回，其余包成 `result`）。 */
function fetcherOf(...replies: readonly unknown[]) {
  const queue = [...replies];
  return vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === CARD_URL) {
      return json({ name: 'Remote', url: ENDPOINT, capabilities: {} });
    }
    const next = queue.shift();
    return next instanceof Response ? next : json({ jsonrpc: '2.0', id: 'x', result: next });
  });
}

async function runWith(
  fetcher: ReturnType<typeof fetcherOf>,
  options: { profile?: AgentProfile; signal?: AbortSignal; env?: Record<string, string> } = {},
) {
  const delegate = memberDelegateFor({
    profile: options.profile ?? profileOf(),
    cwd: '/workspace',
    env: options.env ?? {},
    fetcher,
  });
  return delegate?.({
    task: '检查改动',
    signal: options.signal ?? new AbortController().signal,
    member: { name: '评审', expert: 'remote' },
    workItemId: 'w1',
  });
}

function methodsOf(fetcher: ReturnType<typeof fetcherOf>): readonly string[] {
  return fetcher.mock.calls
    .filter(([url]) => url === ENDPOINT)
    .map(
      ([, init]) => (JSON.parse(String((init as RequestInit).body)) as { method: string }).method,
    );
}

describe('远程任务轮询到终态', () => {
  it('回的是任务时按 tasks/get 轮询；结论从正文、产出与状态消息三处收', async () => {
    const fetcher = fetcherOf(
      { kind: 'task', id: 't1', status: { state: 'working' } },
      {
        kind: 'task',
        id: 't1',
        status: {
          state: 'TASK_STATE_COMPLETED',
          message: { parts: [{ type: 'text', text: '状态说明' }] },
        },
        parts: [{ kind: 'text', text: '正文' }, { kind: 'data' }],
        artifacts: [{ parts: [{ kind: 'text', text: '产出' }] }],
      },
    );

    await expect(runWith(fetcher)).resolves.toBe('正文\n\n产出\n\n状态说明');
    expect(methodsOf(fetcher)).toEqual(['message/send', 'tasks/get']);
    const [, init] = fetcher.mock.calls.at(-1) ?? [];
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({ params: { id: 't1' } });
  });

  it.each(['failed', 'canceled', 'rejected'])('终态 %s 当场失败，带上对方说的话', async (state) => {
    const fetcher = fetcherOf({
      kind: 'task',
      id: 't1',
      status: { state, message: { parts: [{ kind: 'text', text: '额度用完' }] } },
    });

    await expect(runWith(fetcher)).rejects.toThrow(state);
    await expect(runWith(fetcherOf({ kind: 'task', id: 't1', status: { state } }))).rejects.toThrow(
      state,
    );
    expect(methodsOf(fetcher)).toEqual(['message/send']);
  });

  it('失败时对方说的话附在后面；没说话时不留一个空尾巴', async () => {
    const said = await runWith(
      fetcherOf({
        kind: 'task',
        id: 't1',
        status: { state: 'failed', message: { parts: [{ kind: 'text', text: '额度用完' }] } },
      }),
    ).catch((error: Error) => error.message);
    const silent = await runWith(
      fetcherOf({ kind: 'task', id: 't1', status: { state: 'failed' } }),
    ).catch((error: Error) => error.message);

    expect(said).toContain('额度用完');
    expect(said).not.toBe(silent);
    expect(said?.startsWith(String(silent))).toBe(true);
  });

  it('已完成却没有文本、或任务没有 id 时报出来，不交一份空结论', async () => {
    await expect(runWith(fetcherOf({ kind: 'message', parts: [] }))).rejects.toThrow();
    await expect(
      runWith(fetcherOf({ kind: 'task', status: { state: 'completed' } })),
    ).rejects.toThrow();
    const untracked = fetcherOf({ kind: 'task', id: '', status: { state: 'working' } });
    await expect(runWith(untracked)).rejects.toThrow();
    expect(methodsOf(untracked)).toEqual(['message/send']);
    await expect(runWith(fetcherOf('not-an-object'))).rejects.toThrow();
  });

  it('轮询途中被中断时立刻停下，不再发下一问', async () => {
    const controller = new AbortController();
    const fetcher = fetcherOf({ kind: 'task', id: 't1', status: { state: 'working' } });
    const pending = runWith(fetcher, { signal: controller.signal });
    await vi.waitFor(() => expect(methodsOf(fetcher)).toEqual(['message/send']));

    const reason = new Error('fixture-stop');
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(methodsOf(fetcher)).toEqual(['message/send']);
  });

  it('开始轮询前就已中断时不等，直接停下', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === CARD_URL) {
        return json({ name: 'Remote', url: ENDPOINT });
      }
      controller.abort();
      return json({ result: { kind: 'task', id: 't1', status: { state: 'working' } } });
    });

    await expect(runWith(fetcher, { signal: controller.signal })).rejects.toBeDefined();
    expect(methodsOf(fetcher)).toEqual(['message/send']);
  });
});

describe('请求本身失败', () => {
  it('HTTP 失败与 JSON-RPC 错误都报出来，按错误码区分并带上对端给的状态', async () => {
    await expect(runWith(fetcherOf(new Response('', { status: 502 })))).rejects.toMatchObject({
      code: 'remote-http-failed',
      details: { status: 502 },
    });
    await expect(
      runWith(fetcherOf(json({ jsonrpc: '2.0', id: 'x', error: { code: -32000 } }))),
    ).rejects.toMatchObject({ code: 'remote-rpc-error', details: { error: { code: -32000 } } });
  });
});

describe('凭据', () => {
  it('档案要求凭据而环境里没有时，一个 JSON-RPC 请求都不发', async () => {
    const fetcher = fetcherOf({ kind: 'message', parts: [{ kind: 'text', text: '结果' }] });

    await expect(runWith(fetcher, { profile: profileOf('REMOTE_TOKEN') })).rejects.toThrow(
      'REMOTE_TOKEN',
    );
    expect(methodsOf(fetcher)).toEqual([]);
  });

  it('没给凭据环境时从运行环境里取；档案不要求凭据时不带认证头', async () => {
    const withToken = fetcherOf({ kind: 'message', parts: [{ kind: 'text', text: '结果' }] });
    await runWith(withToken, { profile: profileOf('REMOTE_TOKEN'), env: { REMOTE_TOKEN: 'tk' } });
    const withoutToken = fetcherOf({ kind: 'message', parts: [{ kind: 'text', text: '结果' }] });
    await runWith(withoutToken);

    const headersOf = (fetcher: ReturnType<typeof fetcherOf>) =>
      (fetcher.mock.calls.find(([url]) => url === ENDPOINT)?.[1] as RequestInit).headers;
    expect(headersOf(withToken)).toMatchObject({ authorization: 'Bearer tk' });
    expect(headersOf(withoutToken)).not.toHaveProperty('authorization');
  });

  it('未定义的环境项被剔除', () => {
    expect(definedEnvironment({ A: '1', B: undefined })).toEqual({ A: '1' });
  });
});
