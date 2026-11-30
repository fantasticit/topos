import { useRef } from 'react';
import { Button } from '@topos/ui/controls.js';
import { Link } from 'lucide-react';
import { providerShortName, type ModelProvider } from '../model/model-providers.js';
import { ProviderLogo } from './ProviderLogo.js';
import {
  ProviderSelectionGrid,
  CUSTOM_PROVIDER_CHOICE,
  isLocalProvider,
} from './ProviderSelectionGrid.js';
import styles from './provider-selection-grid.module.css';

export function ProviderConnectionChoices(props: {
  providers: readonly ModelProvider[];
  selectedId: string | undefined;
  query: string;
  connected(provider: ModelProvider): boolean;
  onSelect(id: string): void;
  onChange(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const selected = props.providers.find((one) => one.id === props.selectedId);
  const custom = props.selectedId === 'custom';
  return (
    <div ref={root} className={styles.groups}>
      <ProviderSelectionGrid
        choices={[
          ...props.providers
            .filter((one) =>
              one.name.toLocaleLowerCase().includes(props.query.trim().toLocaleLowerCase()),
            )
            .map((one) => ({
              id: one.id,
              name: providerShortName(one),
              subtitle: props.connected(one) ? '已连接' : (one.note ?? '模型服务'),
              local: isLocalProvider(one.baseUrl, one.local),
            })),
          CUSTOM_PROVIDER_CHOICE,
        ]}
        selectedId={props.selectedId}
        onSelect={props.onSelect}
      />
      {selected || custom ? (
        <div className={styles.identity}>
          {selected ? (
            <ProviderLogo
              id={selected.id}
              name={selected.name}
              size={24}
              fallback={isLocalProvider(selected.baseUrl, selected.local) ? 'terminal' : 'initial'}
            />
          ) : (
            <Link size={24} aria-hidden="true" />
          )}
          <strong>{selected ? providerShortName(selected) : CUSTOM_PROVIDER_CHOICE.name}</strong>
          <Button
            aria-label="更换"
            onClick={() => {
              props.onChange();
              root.current?.querySelector<HTMLButtonElement>('[data-model-provider]')?.focus();
            }}
          >
            更换
          </Button>
        </div>
      ) : null}
    </div>
  );
}
