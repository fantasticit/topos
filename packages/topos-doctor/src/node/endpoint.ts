/**
 * 端点探测：**真发一次请求**。"配置里写了地址"证明不了它通。
 *
 * 只接受**已经解析好**的地址、缺项与出处——设置解析不进这个包（design D5）：
 * 命令行的配置来自环境变量 + 配置文件，桌面的来自 `config.json` 的模型档案，
 * 两边不可能共用也不需要共用。
 */
import type { EndpointFacts, SettingSources } from '../facts.js';

import { messageOf } from './errors.js';

/** 端点连通性探针。缺省真发一次请求；测试与宿主注入替身。 */
export type EndpointProbe = (baseUrl: string) => Promise<{ ok: boolean; detail: string }>;

const DEFAULT_TIMEOUT_MS = 5_000;

export interface EndpointProbeInput {
  /** 解析出来的端点地址。`undefined` 表示没配全，此时**一个请求都不发**。 */
  readonly baseUrl: string | undefined;
  /** 没配全时缺的是哪几项。原样带进事实里，由调用方决定怎么叫它们。 */
  readonly missing: readonly string[];
  readonly sources: SettingSources;
  readonly probe?: EndpointProbe | undefined;
  readonly timeoutMs?: number | undefined;
}

/** 缺省探针：真发一次请求。连不通与"通了但返回 4xx"都算通——我们探的是链路。 */
async function defaultProbe(
  baseUrl: string,
  timeoutMs: number,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const response = await fetch(baseUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: true, detail: `HTTP ${response.status}` };
  } catch (error: unknown) {
    return { ok: false, detail: messageOf(error) };
  }
}

export async function probeEndpoint(input: EndpointProbeInput): Promise<EndpointFacts> {
  if (input.baseUrl === undefined) {
    return {
      configured: false,
      missing: input.missing,
      reachable: undefined,
      detail: `未配置：${input.missing.join('、')}`,
      sources: input.sources,
    };
  }
  const probe =
    input.probe ?? ((url: string) => defaultProbe(url, input.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  // 探针**自己**炸了也只输在这一项上：自检的存在意义就是在环境不全时说清缺了什么，
  // 它自己先崩掉，等于把"哪里坏了"换成了"整个都坏了"。缺省探针内部已经兜住了，
  // 但 `EndpointProbe` 是转出去的类型，宿主换一个实现进来就不再有那道兜底。
  try {
    const result = await probe(input.baseUrl);
    return {
      configured: true,
      missing: [],
      reachable: result.ok,
      detail: result.detail,
      sources: input.sources,
    };
  } catch (error: unknown) {
    return {
      configured: true,
      missing: [],
      reachable: false,
      detail: messageOf(error),
      sources: input.sources,
    };
  }
}
