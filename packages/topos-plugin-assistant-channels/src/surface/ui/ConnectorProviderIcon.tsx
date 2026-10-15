import { ChatCircle } from '@phosphor-icons/react';
import { type ConnectorDefinition } from '../model/connector-types.js';
import { FeishuIcon } from './FeishuIcon.js';

export function ConnectorProviderIcon(props: { definition: ConnectorDefinition; size: number }) {
  if (props.definition.id === 'feishu') {
    return <FeishuIcon size={props.size} />;
  }
  const safe =
    props.definition.icon !== undefined &&
    /^data:image\/(?:png|webp|svg\+xml);base64,/u.test(props.definition.icon);
  return safe ? (
    <img
      src={props.definition.icon}
      width={props.size}
      height={props.size}
      alt=""
      draggable={false}
      data-provider-icon={props.definition.id}
      style={{ flexShrink: 0 }}
    />
  ) : (
    <ChatCircle size={props.size} style={{ flexShrink: 0 }} />
  );
}
