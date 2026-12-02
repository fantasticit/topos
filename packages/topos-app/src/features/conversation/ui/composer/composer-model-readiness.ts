import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
import { isListedModelCompatible, MAIN_MODEL_REQUIREMENTS } from '@/features/models/model/index.js';

/** 任务选择优先于默认模型；模型组的成员与执行策略仍由宿主校验。 */
export function composerModelReady(
  models: readonly ListedModel[],
  currentModelId: string | null,
  selection: ModelSelection | undefined,
  savingQueuedInput = false,
) {
  // 保存已有排队输入不发起新的模型运行。
  // 引擎行交给贡献它的插件整会话处理，不走主模型；能否执行由该插件的恢复提示说明。
  if (savingQueuedInput || selection?.kind === 'engine') {
    return true;
  }
  const usable = models.filter((model) => isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS));
  if (selection?.kind === 'group') {
    return usable.length > 0;
  }
  const profileId = selection?.profileId ?? currentModelId;
  return usable.some((model) => model.id === profileId);
}

/**
 * 配置提示与发送阻断共用判据；有独立收件人的输入沿贡献方契约处理。
 * `collapsed`（主模型那几样控件收不收起）缺省同 `addressed`；模型优先绑定的会话交给插件但不收起。
 */
export function composerModelGate(
  ready: boolean | undefined,
  addressed: boolean,
  blocked: string | undefined,
  models: readonly ListedModel[] | undefined,
  collapsed: boolean = addressed,
) {
  const required = ready === false && !addressed;
  const configured = (models?.length ?? 0) > 0;
  return {
    required,
    configured,
    external: collapsed,
    reason: blocked ?? (required ? '请先配置模型后发送。' : undefined),
  };
}

/** 外观与提交共用模型门禁，附件输入也属于可发送内容。 */
export function composerSendUnavailable(
  stopping: boolean,
  attachments: number,
  draft: string,
  reason?: string,
): boolean {
  return !stopping && ((attachments === 0 && !draft.trim()) || reason !== undefined);
}

/** 空输入保留可点击反馈；模型缺席时由模型配置提示承担唯一说明。 */
export function composerSendRefusal(
  blocked: string | undefined,
  attempted: boolean,
  modelRequired: boolean,
  draft: string,
  attachments: number,
): string | undefined {
  if (blocked || !attempted || modelRequired) {
    return blocked;
  }
  return composerSendUnavailable(false, attachments, draft)
    ? '请输入消息或添加附件后发送。'
    : undefined;
}
