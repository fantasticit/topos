import type { InputResponder, Tool } from '@topos/core';
import type { Binding, ConnectorAttachment } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import { connectorAttachments, connectorFileRefs } from './files.js';
import { connectorManagerFor } from './wiring.js';

export async function connectorTools(
  host: ToposHost,
  workspaceId: string,
  ask: InputResponder,
  signal: AbortSignal,
  sessionId?: string,
): Promise<readonly Tool[]> {
  const manager = connectorManagerFor(host);
  const snapshot = await manager.list();
  const targets = snapshot.bindings.filter((one) => one.workspaceId === workspaceId);
  if (targets.length === 0) {
    return [];
  }
  return [
    {
      name: 'connector_send',
      description: connectorSendDescriptionOf(targets, sessionId),
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          text: { type: 'string' },
          files: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 10,
          },
        },
        required: ['target'],
      },
      execute: async (input) => {
        const value =
          typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
        const selected = targets.find((one) => one.id === value.target);
        const target =
          targets.find(
            (one) =>
              one.sessionId === sessionId && selected !== undefined && sameRecipient(one, selected),
          ) ?? selected;
        const text = value.text === undefined ? '' : value.text;
        const files = connectorFileRefs(value.files);
        if (
          target === undefined ||
          typeof text !== 'string' ||
          files === undefined ||
          (text.trim() === '' && files.length === 0)
        ) {
          return { ok: false, output: '请选择当前工作区已经绑定的收件目标，并提供文字或文件。' };
        }
        const connection = snapshot.connections.find((one) => one.id === target.connectionId);
        const definition = snapshot.catalog.find((one) => one.id === connection?.provider);
        let attachments: readonly ConnectorAttachment[];
        try {
          attachments = await connectorAttachments(
            host,
            workspaceId,
            files,
            definition?.capabilities.media?.outbound ?? [],
          );
        } catch (error) {
          return { ok: false, output: attachmentFailureOf(error) };
        }
        if (target.sessionId !== sessionId) {
          const answer = await ask(
            {
              type: 'input',
              prompt: `确认发送消息至${target.group ? '群' : '成员'} ${target.conversation}：\n\n${text}`,
              choices: [
                { id: 'send', label: '发送消息' },
                { id: 'cancel', label: '取消' },
              ],
              allowCustom: false,
            },
            { signal },
          );
          if (answer.outcome !== 'answered' || answer.choiceId !== 'send') {
            return { ok: false, output: '本次主动发送已取消。不要要求用户再次确认这次发送。' };
          }
        }
        const id = await manager.engine.queueDelivery(target.id, text, undefined, attachments);
        await manager.engine.flush();
        const delivery = (await manager.list()).deliveries.find((one) => one.id === id);
        return { ok: true, output: JSON.stringify({ deliveryId: id, state: delivery?.state }) };
      },
    },
  ];
}

function sameRecipient(left: Binding, right: Binding): boolean {
  return (
    left.connectionId === right.connectionId &&
    left.conversation === right.conversation &&
    left.sender === right.sender &&
    left.group === right.group
  );
}

/**
 * 工具描述。**它决定模型认为「把一份文件交给人」有几条路。**
 *
 * 实测事故（`openspec/changes/topos-external-agent/diagnosis-image-delivery.md` 毛病一）：
 * 用户在对话里说「把真机图片发给我看看看」，模型把四张图发去了微信，对话流里一张没有。
 * 查下来不是判断失误——**这一句此前是全仓唯一写着「发送文字或工作区文件」的工具描述**，
 * 而真正会在对话里长出一行图片的 `artifact_publish`，描述里只说「交付目录 / 资料库 /
 * 后续会话也能检索」，一个字都没提对话。模型手上没有第二个选项。
 *
 * 所以这一句改成**排他**的：它是发到**别的**会话去的；要让眼前这个人看见一份文件，
 * 那是 `artifact_publish` 的事。**方向只许收窄**——入参、装载条件与桌面确认闸一个字未动，
 * 这里没有一句在告诉模型「可以往外发更多东西」。
 *
 * 目标表多带一格 `current`：`Binding.sessionId` 一直算得出来，此前被 `map` 掉了，
 * 于是模型看到的是几个不透明的 hex，其中两个 `conversation` 还一模一样
 * （同一个人换过一次工作区就多一条历史绑定，**没有任何一处会删旧的**），只能猜。
 */
export function connectorSendDescriptionOf(
  targets: readonly Binding[],
  sessionId: string | undefined,
): string {
  const listed = targets.map(({ id, conversation, group, sessionId: bound }) => ({
    id,
    conversation,
    group,
    current: bound === sessionId,
  }));
  return (
    '向**别的**已绑定消息会话主动发送文字或文件。' +
    '要让当前对话里的用户看见一份文件（图片、报告、数据），用 artifact_publish——' +
    '交付出去的产物会当场出现在这次对话里，不必也不该为此调用本工具。' +
    '最终文字答复会自动回传当前会话，普通回复同样无需调用本工具。' +
    '回复标着 current 的那个目标无需再次确认；发送到其他目标仍需桌面端确认。' +
    `files 填工作区内的文件路径。可用目标：${JSON.stringify(listed)}`
  );
}

/**
 * 附件没发出去时对用户说的话。
 *
 * 这里此前是 `catch {}`，把**五种截然不同的失败**（路径越界 / 文件不存在 / 超 100 MB /
 * 连接器不支持该类型 / 写入对象库失败，见 `files.ts`）塌成同一句猜测。实测那一轮里
 * 模型因此定不了因，只能换个目标反复试——试出来的「第二通道通了」是运气，不是诊断。
 *
 * 格式与 `collectFailedMessageOf` 同一条：**人话在前、原始错误在后**。原始错误长这样
 * `ENOENT: no such file or directory, stat '…'`，摆在「为什么」那一格上就是规则明令禁止的
 * 「拿异常串当解释」；但它是唯一说得出到底是哪一种失败的线索，不能丢。
 */
export function attachmentFailureOf(error: unknown): string {
  return (
    '附件未发送。请确认文件位于当前工作区、大小不超过 100 MB，且连接器支持该文件类型，然后重试。' +
    `原因：${error instanceof Error ? error.message : String(error)}`
  );
}
