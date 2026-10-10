import { asSession } from '@/features/conversation/data/sessions-parse.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { pluginOwnerOf } from '@/platform/host/plugin-control.js';

/**
 * 执行目录写给哪个插件：声明了会话绑定 control 的那一个（动态发现，不写死插件标识）。
 * 发现不了就当场失败——那正是「执行这一句的插件当前不可用」，草稿留在输入框里。
 */
const EXTERNAL_PROJECT_OWNER_CONTROL = 'external-agent.binding';

/**
 * 开一条新会话。**不在这里订它**——订阅统一归 `use-session-attach.ts`。
 *
 * 两处都订的后果不是"多订一次没关系"：宿主对没有内存帧的会话会去读盘投影
 * （`history-replay.ts`），于是一条刚建好的会话会收到一份由 `session.started` 投影
 * 出来的、带着回放收尾提示的空历史。订阅只留一个落点，这种事就问不出来。
 */
export async function startSession(
  bridge: HostBridge,
  workspaceId: string,
  engine?: { agent: string; project: string },
): Promise<UiSession> {
  return asSession(
    await bridge.call('session.create', {
      workspaceId,
      ...(engine === undefined ? {} : { engine }),
    }),
  );
}

export async function submitTurn(
  bridge: HostBridge,
  sessionId: string,
  text: string,
  sandboxMode: string,
  modelProfileId?: string,
  thinkingValue?: string,
  externalProject?: string,
  /** 交给插件的提交附注（U20）：输入坞只放进这一句交给的那个插件写下的那一份。 */
  annotations?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): Promise<void> {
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
  const legacy =
    externalProject === undefined || externalProject.trim() === ''
      ? undefined
      : {
          [await pluginOwnerOf(bridge, EXTERNAL_PROJECT_OWNER_CONTROL)]: {
            project: externalProject,
          },
        };
  const merged =
    annotations === undefined && legacy === undefined ? undefined : { ...legacy, ...annotations };
  await bridge.call('session.submit', {
    sessionId,
    text,
    sandboxMode,
    // 宿主只按插件标识原样转交，不读内容。
    ...(merged === undefined ? {} : { annotations: merged }),
    ...(thinkingValue === undefined ? {} : { thinkingValue }),
    ...(modelProfileId === undefined || modelProfileId === '' ? {} : { modelProfileId }),
  });
}

export async function interruptTurn(bridge: HostBridge, sessionId: string): Promise<void> {
  await bridge.call('session.interrupt', { sessionId });
}
