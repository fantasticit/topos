/**
 * 「我的文件」隔离界面的假界面桥：按方法名应答，逐条记下平台调用与本插件 control 调用。
 */
import type { LibrarySurfaceCalls } from '@/surface/library/data/library-service.js';

export interface RecordedCall {
  readonly kind: 'platform' | 'control';
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

export function fakeSurfaceClient(
  answers: Readonly<Record<string, unknown>> = {},
): LibrarySurfaceCalls & { readonly calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const answer = async (key: string) => {
    const value = answers[key];
    if (value instanceof Error) {
      throw value;
    }
    return typeof value === 'function' ? (value as () => unknown)() : value;
  };
  return {
    calls,
    async call(method, params) {
      calls.push({ kind: 'platform', method, params });
      return answer(method);
    },
    async callControl(method, params) {
      calls.push({ kind: 'control', method, params });
      return answer(method);
    },
  };
}

export function controlCalls(
  client: { readonly calls: readonly RecordedCall[] },
  method: string,
): readonly (Readonly<Record<string, unknown>> | undefined)[] {
  return client.calls
    .filter((call) => call.kind === 'control' && call.method === method)
    .map((call) => call.params);
}
