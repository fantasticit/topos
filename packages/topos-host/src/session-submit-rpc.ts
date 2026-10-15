import type { ToposHost } from './host.js';
import type { SandboxOption } from './types.js';
import { optionalString, requiredString } from './json-rpc.js';
import { submitAnnotationsOf } from './submit-annotations.js';

export function submitFrom(
  host: ToposHost,
  params: Record<string, unknown>,
  sandboxMode: SandboxOption,
): Promise<unknown> {
  return host.submit(
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    sandboxMode,
    // 会话级的模型选择：界面上那个下拉挑的是这一段对话用它，不改全局默认。
    optionalString(params, 'modelProfileId'),
    undefined,
    undefined,
    optionalString(params, 'thinkingValue'),
    submitAnnotationsOf(params.annotations),
  );
}
