import type { ToposHost } from './host.js';
import type { SandboxOption } from './types.js';
import { optionalString, requiredString } from './json-rpc.js';
import { submitAnnotationsOf } from './submit-annotations.js';
import { modelError, record, text } from './model-management-values.js';
import { submittedEngineOf } from './session-engines.js';
import { hasInputImages, imageAttachmentPathsOf, prepareInputImages } from './input-images.js';
import { updateQueued } from './run-queue.js';
import { steerSession } from './run-steer.js';

const SELECTION_KINDS: readonly unknown[] = ['profile', 'group', 'engine'];

export async function submitFrom(
  host: ToposHost,
  params: Record<string, unknown>,
  sandboxMode: SandboxOption,
): Promise<unknown> {
  const selection = params.modelSelection === undefined ? undefined : record(params.modelSelection);
  if (selection !== undefined && !SELECTION_KINDS.includes(selection.kind)) {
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
  /*
   * 引擎选择不解析主模型档案，也不借 `sandboxMode`（它的缺省是最宽档）：档位走 `permission`，
   * 随选择交给认领落点。这一句不会落到主模型上，沙箱档位因此只给最窄的占位。
   */
  const engine =
    selection?.kind === 'engine' ? await submittedEngineOf(host, selection, params) : undefined;
  return host.submit(
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    engine === undefined ? sandboxMode : 'read-only',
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
    undefined,
    engine,
    engine === undefined ? imageAttachmentPathsOf(params.imageAttachmentPaths) : undefined,
  );
}

/**
 * `session.steer`（协议次版本 15）：运行进行中插话。答 `accepted: false` 时什么都没写，调用方
 * 改走 `session.submit`（排队）——「执行方不收插话时退回排队」由调用方完成，宿主不替它猜档位与模型。
 */
export function steerFrom(host: ToposHost, params: Record<string, unknown>) {
  return steerSession(
    host,
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    optionalString(params, 'inputId'),
  );
}

export async function updateQueuedFrom(host: ToposHost, params: Record<string, unknown>) {
  const sessionId = requiredString(params, 'sessionId');
  const id = requiredString(params, 'id');
  const message = requiredString(params, 'text');
  const item = host.sessions.queueOf(sessionId).find((one) => one.id === id);
  if (item === undefined || item.preapproval !== undefined || item.engine !== undefined) {
    return updateQueued(host, sessionId, id, message);
  }
  const paths = imageAttachmentPathsOf(params.imageAttachmentPaths);
  if (paths === undefined && hasInputImages(item) && message !== item.text) {
    return modelError('INVALID_PARAMS', '这条排队消息包含图片。请在支持图片附件的客户端修改。');
  }
  if (paths === undefined || JSON.stringify(paths) === JSON.stringify(item.imageAttachmentPaths)) {
    return updateQueued(host, sessionId, id, message);
  }
  if (paths.length === 0) {
    return updateQueued(host, sessionId, id, message, {
      imageAttachmentPaths: [],
      imageAttachments: [],
    });
  }
  const { profile } = await host.requireModel(item.modelProfileId, item.selectedModel);
  const images = await prepareInputImages(host, sessionId, paths, profile);
  return updateQueued(host, sessionId, id, message, { imageAttachments: [], ...images }, item);
}
