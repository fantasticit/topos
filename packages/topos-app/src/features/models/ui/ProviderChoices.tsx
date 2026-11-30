import { presetProviders, providerShortName } from '../model/model-providers.js';
import type { ContributedProvider } from '../model/contributed-provider.js';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import {
  ProviderSelectionGrid,
  CUSTOM_PROVIDER_CHOICE,
  isLocalProvider,
  type ProviderChoice,
} from './ProviderSelectionGrid.js';

export function ProviderChoices(props: {
  providers: readonly ContributedProvider[];
  onProvider(kind: string): void;
  onApi(id: string): void;
}) {
  const contributed = props.providers.filter((one) => one.available);
  const presets = presetProviders().filter(
    (one) => !contributed.some((provider) => provider.kind === one.id),
  );
  const choices: ProviderChoice[] = [
    ...contributed.map((one) => ({
      id: one.kind,
      name: one.displayName,
      subtitle: one.local ? '本机模型服务' : '模型服务',
      local: one.local === true,
      ...(/^data:image\//u.test(one.icon ?? '')
        ? { icon: <ProviderIcon icon={one.icon} size={24} /> }
        : {}),
    })),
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
          if (contributed.some((one) => one.kind === id)) {
            props.onProvider(id);
          } else {
            props.onApi(id);
          }
        }}
      />
    </>
  );
}
