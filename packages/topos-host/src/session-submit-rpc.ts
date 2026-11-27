import type { ToposHost } from './host.js';
import type { SandboxOption } from './types.js';
import { optionalString, requiredString } from './json-rpc.js';
import { submitAnnotationsOf } from './submit-annotations.js';
import { modelError, record, text } from './model-management-values.js';

export function submitFrom(
  host: ToposHost,
  params: Record<string, unknown>,
  sandboxMode: SandboxOption,
): Promise<unknown> {
  const selection = params.modelSelection === undefined ? undefined : record(params.modelSelection);
  if (selection !== undefined && selection.kind !== 'profile' && selection.kind !== 'group') {
    return modelError('INVALID_PARAMS', '模型选择类型无效，请重新选择。');
  }
  if (
    selection !== undefined &&
    (params.modelProfileId !== undefined || params.thinkingValue !== undefined)
  ) {
    return modelError('INVALID_PARAMS', '模型选择参数冲突，请重新选择。');
  }
  const groupId = selection?.kind === 'group' ? text(selection.groupId) : undefined;
  const inputId = optionalString(params, 'inputId');
  if (groupId !== undefined && inputId === undefined) {
    return modelError('INVALID_PARAMS', '模型组提交需要输入标识，请重新发送。');
  }
  return host.submit(
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    sandboxMode,
    // 会话级的模型选择：界面上那个下拉挑的是这一段对话用它，不改全局默认。
    selection?.kind === 'profile'
      ? text(selection.profileId)
      : optionalString(params, 'modelProfileId'),
    undefined,
    inputId,
    selection?.kind === 'profile'
      ? optionalString(selection, 'thinkingValue')
      : optionalString(params, 'thinkingValue'),
    submitAnnotationsOf(params.annotations),
    undefined,
    groupId,
  );
}
