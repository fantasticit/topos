import { presetProviders, providerShortName } from '../model/model-providers.js';
import type { ContributedProvider } from '../model/contributed-provider.js';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import {
  ProviderSelectionGrid,
  CUSTOM_PROVIDER_CHOICE,
  isLocalProvider,
  type ProviderChoice,
} from './ProviderSelectionGrid.js';

/** 插件贡献的可用来源，按选择卡片呈现。与内置预设同 id 时由插件接管。 */
export function contributedChoices(providers: readonly ContributedProvider[]): ProviderChoice[] {
  return providers
    .filter((one) => one.available)
    .map((one) => ({
      id: one.kind,
      name: one.displayName,
      subtitle: one.local ? '本机模型服务' : '模型服务',
      local: one.local === true,
      ...(/^data:image\//u.test(one.icon ?? '')
        ? { icon: <ProviderIcon icon={one.icon} size={24} /> }
        : {}),
    }));
}

export function ProviderChoices(props: {
  providers: readonly ContributedProvider[];
  onProvider(kind: string): void;
  onApi(id: string): void;
}) {
  const contributed = contributedChoices(props.providers);
  const presets = presetProviders().filter(
    (one) => !contributed.some((provider) => provider.id === one.id),
  );
  const choices: ProviderChoice[] = [
    ...contributed,
    ...presets.map((one) => ({
      id: one.id,
      name: providerShortName(one),
      subtitle: one.note ?? '模型服务',
      local: isLocalProvider(one.baseUrl, one.local),
    })),
    CUSTOM_PROVIDER_CHOICE,
  ];
  return (
    <>
      <ProviderSelectionGrid
        choices={choices}
        onSelect={(id) => {
          if (contributed.some((one) => one.id === id)) {
            props.onProvider(id);
          } else {
            props.onApi(id);
          }
        }}
      />
    </>
  );
}
