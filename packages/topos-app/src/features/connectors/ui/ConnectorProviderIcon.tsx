import { MessageCircle } from 'lucide-react';

import { type ConnectorDefinition } from '@/features/connectors/model/connector-types.js';

export function ConnectorProviderIcon(props: { definition: ConnectorDefinition; size: number }) {
  const source = safeIcon(props.definition.icon);
  return source === undefined ? (
    <MessageCircle size={props.size} />
  ) : (
    <img
      src={source}
      width={props.size}
      height={props.size}
      alt=""
      draggable={false}
      data-provider-icon={props.definition.id}
    />
  );
}

/** 插件图标只接受内嵌图片，避免渲染一张图就向插件指定的外部地址泄露访问信息。 */
function safeIcon(icon: string | undefined): string | undefined {
  return icon !== undefined && /^data:image\/(?:png|webp|svg\+xml);base64,/u.test(icon)
    ? icon
    : undefined;
}
