import { useState } from 'react';
import { Select } from 'antd';
import { Wrench } from '@phosphor-icons/react';
import { CollectionShell, ActionButton, SettingsRow, Switch } from '@topos/ui/v6.js';
import {
  usePreferenceResource,
  type PreferenceCall,
} from '../application/use-preference-resource.js';
import styles from './preferences-v6.module.css';

interface ToolCatalog {
  readonly userRevision: number;
  readonly workspaceRevision: number;
  readonly commandUnavailableReason?: string;
  readonly items: readonly {
    key: string;
    title: string;
    description: string;
    configurable: boolean;
    requestedEnabled: boolean;
    effectiveEnabled: boolean;
    source: string;
  }[];
}
export function BuiltinToolsCenter(props: {
  call: PreferenceCall;
  workspaceId?: string | undefined;
  visible: boolean;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('user');
  const resource = usePreferenceResource<ToolCatalog>(
    props.call,
    'security.tools.list',
    { workspaceId: props.workspaceId ?? '' },
    props.visible,
  );
  const items =
    resource.value?.items.filter((item) =>
      `${item.title} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  let status: 'loading' | 'error' | 'empty' | 'no-results' | 'ready' = 'ready';
  if (resource.loading && resource.value === null) {
    status = 'loading';
  } else if (resource.error !== '') {
    status = 'error';
  } else if (resource.value?.items.length === 0) {
    status = 'empty';
  } else if (items.length === 0) {
    status = 'no-results';
  }
  const save = (key: string, enabled: boolean | null) =>
    resource.execute(() =>
      props.call('security.tools.save', {
        workspaceId: props.workspaceId,
        scope,
        key,
        enabled,
        expectedRevision:
          scope === 'user' ? resource.value?.userRevision : resource.value?.workspaceRevision,
      }),
    );
  return (
    <div className={styles.toolCollection}>
      <div className={styles.toolHeading}>
        <div>
          <h2>内置工具</h2>
          <p>设置个人默认值，或为当前工作区单独配置。修改从下一次运行开始生效。</p>
        </div>
        <Select
          aria-label="设置范围"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'user', label: '个人默认' },
            { value: 'workspace', label: '当前工作区', disabled: !props.workspaceId },
          ]}
        />
      </div>
      <CollectionShell
        title="内置工具"
        headingPresentation="hidden"
        query={query}
        onQuery={setQuery}
        status={status}
        layout="rows"
        empty={{ title: props.workspaceId ? '当前没有可配置的内置工具' : '请先打开工作区' }}
        error={{ message: resource.error, retry: () => void resource.refresh() }}
      >
        {resource.value?.commandUnavailableReason ? (
          <p className={styles.muted}>{resource.value.commandUnavailableReason}</p>
        ) : null}
        <div className={styles.toolRows}>
          {items.map((item) => (
            <SettingsRow
              key={item.key}
              title={
                <span className={styles.toolTitle}>
                  <Wrench size={16} aria-hidden="true" />
                  {item.title}
                </span>
              }
              description={
                <>
                  <span>{item.description}</span>
                  {item.requestedEnabled && !item.effectiveEnabled ? (
                    <span className={styles.muted}>依赖的工具未启用</span>
                  ) : null}
                </>
              }
            >
              {item.source !== 'default' ? (
                <ActionButton
                  emphasis="tool"
                  disabled={resource.saving || !item.configurable}
                  onClick={() => void save(item.key, null).catch(() => undefined)}
                >
                  恢复默认
                </ActionButton>
              ) : null}
              <Switch
                aria-label={item.title}
                checked={item.requestedEnabled}
                disabled={resource.saving || !item.configurable}
                onChange={(enabled) => void save(item.key, enabled).catch(() => undefined)}
              />
            </SettingsRow>
          ))}
        </div>
      </CollectionShell>
      <p className={styles.toolCaption}>工作区设置优先于个人默认值，恢复默认后沿用上一级配置。</p>
    </div>
  );
}
