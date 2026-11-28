import { useModelChannels } from '../application/task-model-choice.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { ProviderLogo } from './ProviderLogo.js';

/** 以真实连接键解析品牌，不从用户自定义名称猜测供应商。 */
export function ProviderSourceLogo({
  sourceKey,
  name,
  size = 16,
}: {
  sourceKey: string | null;
  name?: string | undefined;
  size?: number;
}) {
  const settings = useModelSettingsPort();
  const runtime = useModelChannels();
  const channel = [...settings.channels, ...runtime].find((one) => one.id === sourceKey);
  return (
    <ProviderLogo
      id={channel?.provider?.kind ?? channel?.providerId ?? 'unknown'}
      name={name ?? channel?.displayName ?? '未知'}
      size={size}
    />
  );
}
