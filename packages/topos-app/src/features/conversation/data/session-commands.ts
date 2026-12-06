import { asSession } from '@/features/conversation/data/sessions-parse.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
import type { EnginePermissionChoice } from '@/shared/lib/slash.js';

/**
 * 开一条新会话。**不在这里订它**——订阅统一归 `use-session-attach.ts`。
 *
 * 两处都订的后果不是"多订一次没关系"：宿主对没有内存帧的会话会去读盘投影
 * （`history-replay.ts`），于是一条刚建好的会话会收到一份由 `session.started` 投影
 * 出来的、带着回放收尾提示的空历史。订阅只留一个落点，这种事就问不出来。
 */
export async function startSession(bridge: HostBridge, workspaceId: string): Promise<UiSession> {
  return asSession(await bridge.call('session.create', { workspaceId }));
}

export async function submitTurn(
  bridge: HostBridge,
  sessionId: string,
  text: string,
  sandboxMode: string,
  modelProfileId?: string,
  thinkingValue?: string,
  /** 交给插件的提交附注（U20）：输入坞只放进这一句交给的那个插件写下的那一份。 */
  annotations?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  modelSelection?: ModelSelection,
  inputId?: string,
  /** 交给整会话执行引擎时的权限档；没有引擎选择即不带，请求里没有这一格。 */
  permission?: EnginePermissionChoice,
  imageAttachmentPaths?: readonly string[],
  /** 运行中选了插话（U08）：先交 `session.steer`，宿主答不收再照常提交（排队）。 */
  delivery?: 'steer',
): Promise<void> {
  if (
    delivery === 'steer' &&
    (imageAttachmentPaths?.length ?? 0) === 0 &&
    (await steered(bridge, sessionId, text, inputId))
  ) {
    return;
  }
  /*
   * **模型跟着这一次提交走，不改全局默认。**
   *
   * 输入框旁边那个下拉挑的是"这一段对话用它"。从前它调 `model.select`——那是改
   * 全局：用户开着的另一个会话会在下一轮悄悄换掉模型，而那边界面上显示的还是
   * 原来那个。
   *
   * 没挑就**不带这个字段**，那表示"用全局默认"；带一个空串会被宿主当成点名了一个
   * 不存在的档案而报错。
   */
  await bridge.call('session.submit', {
    sessionId,
    text,
    sandboxMode,
    // 宿主只按插件标识原样转交，不读内容。
    ...(annotations === undefined ? {} : { annotations }),
    ...(inputId === undefined ? {} : { inputId }),
    ...(permission === undefined ? {} : { permission }),
    ...(imageAttachmentPaths === undefined ? {} : { imageAttachmentPaths }),
    ...(modelSelection === undefined
      ? legacySelection(modelProfileId, thinkingValue)
      : { modelSelection }),
  });
}

/**
 * 插话交给这一轮。附图的不走这条（插话只带文字），由调用方改走排队。宿主答不收（这一轮已收场、
 * 执行方接不住）或旧宿主不认这个方法，一律当没收下——那一句照常排队，一个字都不丢。
 */
async function steered(
  bridge: HostBridge,
  sessionId: string,
  text: string,
  inputId: string | undefined,
): Promise<boolean> {
  try {
    const reply = (await bridge.call('session.steer', {
      sessionId,
      text,
      ...(inputId === undefined ? {} : { inputId }),
    })) as { readonly accepted?: unknown } | undefined;
    return reply?.accepted === true;
  } catch {
    return false;
  }
}

function legacySelection(modelProfileId?: string, thinkingValue?: string) {
  return {
    ...(thinkingValue === undefined ? {} : { thinkingValue }),
    ...(modelProfileId === undefined || modelProfileId === '' ? {} : { modelProfileId }),
  };
}

export async function interruptTurn(bridge: HostBridge, sessionId: string): Promise<void> {
  await bridge.call('session.interrupt', { sessionId });
}
