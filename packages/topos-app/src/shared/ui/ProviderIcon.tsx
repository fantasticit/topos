import { FeishuIcon } from './FeishuIcon.js';
import { ChatCircle } from '@phosphor-icons/react';

/** 只渲染内嵌图标，避免向外部图像服务器泄露访问信息。 */
export function ProviderIcon(props: {
  icon?: string | undefined;
  size: number;
  provider?: string | undefined;
}) {
  if (props.provider === 'feishu') {
    return <FeishuIcon size={props.size} />;
  }
  const safe = props.icon && /^data:image\/(?:png|webp|svg\+xml);base64,/u.test(props.icon);
  return safe ? (
    <img
      src={props.icon}
      width={props.size}
      height={props.size}
      alt=""
      draggable={false}
      data-provider-icon={props.provider}
      style={{ flexShrink: 0 }}
    />
  ) : (
    <ChatCircle size={props.size} style={{ flexShrink: 0 }} />
  );
}
