import { useRef } from 'react';
import { Button } from '@topos/ui/controls.js';
import { Link } from 'lucide-react';
import {
  localReadinessOf,
  providerShortName,
  type ModelProvider,
} from '../model/model-providers.js';
import { ProviderLogo } from './ProviderLogo.js';
import {
  ProviderSelectionGrid,
  CUSTOM_PROVIDER_CHOICE,
  isLocalProvider,
  type ProviderChoice,
} from './ProviderSelectionGrid.js';
import styles from './provider-selection-grid.module.css';

export function ProviderConnectionChoices(props: {
  providers: readonly ModelProvider[];
  /** 其他来源（插件贡献）的卡片，排在自定义之前。 */
  extra?: readonly ProviderChoice[] | undefined;
  selectedId: string | undefined;
  query: string;
  connected(provider: ModelProvider): boolean;
  onSelect(id: string): void;
  onChange(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const selected = props.providers.find((one) => one.id === props.selectedId);
  const custom = props.selectedId === 'custom';
  const matches = (name: string) =>
    name.toLocaleLowerCase().includes(props.query.trim().toLocaleLowerCase());
  return (
    <div ref={root} className={styles.groups}>
      <ProviderSelectionGrid
        choices={[
          ...props.providers
            .filter((one) => matches(one.name))
            .map((one) => ({
              id: one.id,
              name: providerShortName(one),
              subtitle: props.connected(one) ? '已连接' : subtitleOf(one),
              local: one.local === true,
              ready:
                !props.connected(one) && one.local === true && localReadinessOf(one) === 'ready',
            })),
          ...(props.extra ?? []).filter((one) => matches(one.name)),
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

const LOCAL_SUBTITLES = {
  ready: '已登录，可直接使用',
  'signed-out': '尚未登录',
  missing: '尚未安装',
} as const;

/** 本机程序的副标题读检测结果；判断不了是否登录时沿用原副标题。 */
function subtitleOf(one: ModelProvider): string {
  const readiness = one.local === true ? localReadinessOf(one) : 'unknown';
  return readiness === 'unknown' ? (one.note ?? '模型服务') : LOCAL_SUBTITLES[readiness];
}
