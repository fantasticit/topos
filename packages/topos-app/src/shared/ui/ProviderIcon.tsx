import { MessageCircle as ChatCircle } from '@topos/ui/icons.js';

/** 只渲染内嵌图标，避免向外部图像服务器泄露访问信息；没有图标时画通用占位。 */
export function ProviderIcon(props: { icon?: string | undefined; size: number }) {
  const safe = props.icon && /^data:image\/(?:png|webp|svg\+xml);base64,/u.test(props.icon);
  return safe ? (
    <img
      src={props.icon}
      width={props.size}
      height={props.size}
      alt=""
      draggable={false}
      style={{ flexShrink: 0 }}
    />
  ) : (
    <ChatCircle size={props.size} style={{ flexShrink: 0 }} />
  );
}
