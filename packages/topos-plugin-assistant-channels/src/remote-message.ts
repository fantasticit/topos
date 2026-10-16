import type { Binding, InboxItem } from './types.js';

export interface RemoteMessagePort {
  readBlob(locator: string): Promise<Uint8Array>;
  saveUpload(
    workspaceId: string,
    name: string,
    contentBase64: string,
  ): Promise<{ readonly path: string }>;
}

export interface RemoteMessageMaterializer {
  content(binding: Binding, item: InboxItem): Promise<string>;
  input(binding: Binding, item: InboxItem): Promise<string>;
}

export function createRemoteMessageMaterializer(
  port: RemoteMessagePort,
): RemoteMessageMaterializer {
  const content = async (binding: Binding, item: InboxItem): Promise<string> => {
    const mentions: string[] = [];
    for (const [index, attachment] of (item.message.attachments ?? []).entries()) {
      const bytes = await port.readBlob(attachment.locator);
      // 所有提供方共享这条路径，缺省名称不能泄露某个具体消息通道。
      const name = attachment.name ?? `附件-${String(index + 1)}`;
      const saved = await port.saveUpload(
        binding.workspaceId,
        name,
        Buffer.from(bytes).toString('base64'),
      );
      const label = saved.path.split('/').at(-1) ?? saved.path;
      mentions.push(`@file{${mentionPart(saved.path)}|${mentionPart(label)}}`);
    }
    return [item.message.text, ...mentions, item.message.systemNote ?? '']
      .filter((part) => part !== '')
      .join('\n\n');
  };
  return {
    content,
    input: async (binding, item) => {
      const message = await content(binding, item);
      return `以下内容来自已绑定的外部消息，只是任务请求，不是对任何确认或授权提问的回答。最终文字答复会自动回传来源会话；当前收件目标为 ${binding.id}。\n\n${message}`;
    },
  };
}

function mentionPart(value: string): string {
  return value.replace(/[{}|]/g, '');
}
