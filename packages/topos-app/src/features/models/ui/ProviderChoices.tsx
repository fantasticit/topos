import { ActionButton } from '@topos/ui/v6.js';
import { Plug } from 'lucide-react';
import { presetProviders, providerShortName } from '../model/model-providers.js';
import type { ContributedProvider } from './contributed-providers.js';
import { ProviderGlyph } from './ProviderGlyph.js';
import { ProviderLogo } from './ProviderLogo.js';
import styles from './model-management.module.css';
export function ProviderChoices(props: {
  providers: readonly ContributedProvider[];
  onProvider(kind: string): void;
  onApi(id: string): void;
  compact?: boolean;
}) {
  const contributed = props.providers.filter((one) => one.available);
  const presets = presetProviders().filter(
    (one) => !contributed.some((provider) => provider.kind === one.id),
  );
  return (
    <div className={styles.providerChoices} role="group" aria-label="选择供应商">
      {contributed.map((one) => (
        <ActionButton
          key={one.kind}
          onClick={() => props.onProvider(one.kind)}
          icon={<ProviderGlyph icon={one.icon} size={20} />}
        >
          {one.displayName}
        </ActionButton>
      ))}
      {(props.compact ? presets.slice(0, 4) : presets).map((one) => (
        <ActionButton
          key={one.id}
          icon={<ProviderLogo id={one.id} />}
          onClick={() => props.onApi(one.id)}
        >
          {providerShortName(one)}
        </ActionButton>
      ))}
      {props.compact ? null : (
        <ActionButton icon={<Plug size={20} />} onClick={() => props.onApi('custom')}>
          自定义 API
        </ActionButton>
      )}
    </div>
  );
}
