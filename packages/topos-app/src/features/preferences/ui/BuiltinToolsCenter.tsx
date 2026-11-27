import { useState } from 'react';
import { CollectionShell, ActionButton, ChoiceStrip, SettingsRow, Switch } from '@topos/ui/v6.js';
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
      <p className={styles.muted}>
        管理当前可用的内置工具。修改从下一次运行开始生效，不中断正在运行的任务。
      </p>
      <CollectionShell
        title="内置工具"
        headingPresentation="hidden"
        query={query}
        onQuery={setQuery}
        status={status}
        layout="rows"
        actions={
          <ChoiceStrip
            label="设置范围"
            value={scope}
            onChange={setScope}
            items={[
              { id: 'user', label: '个人默认' },
              { id: 'workspace', label: '当前工作区', disabled: !props.workspaceId },
            ]}
          />
        }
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
              title={item.title}
              description={
                <>
                  <span>{item.description}</span>
                  <span className={styles.muted}>
                    {
                      { workspace: '当前工作区', user: '个人默认', default: '默认设置' }[
                        item.source
                      ]
                    }
                    {item.requestedEnabled && !item.effectiveEnabled ? ' · 依赖的工具未启用' : ''}
                  </span>
                </>
              }
            >
              <ActionButton
                emphasis="tool"
                disabled={resource.saving || !item.configurable}
                onClick={() => void save(item.key, null).catch(() => undefined)}
              >
                继承默认
              </ActionButton>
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
    </div>
  );
}
