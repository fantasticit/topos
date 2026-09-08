import { createFakeHost } from './fake-host.js';

/**
 * **一台把当前会话报成"正在跑"的假宿主**——本轮还在跑时发送，那句话进的是队列。
 *
 * 抽出来给两处共用（`session-queue-wire` 与 `transcript-follow-wire`）：两份逐字相同的
 * 夹具意味着两处要同步维护，而它们守的是同一条链路上的两段。
 *
 * `reply` 用来定制队列那几条 RPC 的回执。**注意 `calls` 是在 `createFakeHost` 自己的
 * `call` 里 push 的**，所以这里提前 `return` 的分支要自己记一笔，否则 RPC 明明发出去了
 * `calls` 里却什么都没有。
 */
export function queueHost(reply: (method: string) => unknown = () => ({ ok: true })) {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list') {
      return [{ sessionId: 's1', workspaceId: 'main', phase: 'running' }];
    }
    if (method.startsWith('session.queue.')) {
      host.calls.push(params === undefined ? { method } : { method, params });
      return reply(method);
    }
    return original(method, params);
  };
  return host;
}

/** 让 React 把信封与随后的重渲染都吐出来。 */
export async function settleFrames(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}
