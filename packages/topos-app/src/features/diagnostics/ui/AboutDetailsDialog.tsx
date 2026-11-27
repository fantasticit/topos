import { openDirectory, fileDialogInvoke } from '@/platform/desktop/desktop-system.js';
import { useState } from 'react';
import { ActionButton, CollectionShell, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useSystemResource } from '../application/use-system-resource.js';
import { useSystemSettings } from '../application/system-context.js';
import type { ComponentInfo, LicenseInfo, LogLocations } from '../model/system-types.js';
import { Notice, ResourceState, SystemDialog } from './SystemPrimitives.js';
import styles from './system-settings.module.css';

export function ComponentVersionsDialog({ onClose }: { onClose(): void }) {
  const state = useSystemResource<{ components: ComponentInfo[]; issues: unknown[] }>(
    'about.components',
  );
  return (
    <SystemDialog title="运行组件版本" onClose={onClose}>
      <ResourceState {...state} retry={() => void state.reload()} />
      <SettingsGroup title="已装配组件">
        {state.data?.components.map((one) => (
          <SettingsRow
            key={one.key}
            title={one.title}
            description={one.source === 'manifest' ? '来自本机发行清单' : '来自实际运行环境'}
          >
            {one.version || '版本不可读取'}
          </SettingsRow>
        ))}
      </SettingsGroup>
      {state.data?.issues.length ? <Notice>部分组件信息暂不可读，其余信息仍可核对。</Notice> : null}
      <p className={styles.hint}>此处只读，不提供未经验证的组件切换或回退。</p>
    </SystemDialog>
  );
}
export function LicenseSourcesDialog({ onClose }: { onClose(): void }) {
  const state = useSystemResource<{ entries: LicenseInfo[]; issues: unknown[] }>('about.licenses');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<LicenseInfo>();
  const { distributionLicenses } = useSystemSettings();
  const all = [...(distributionLicenses ?? []), ...(state.data?.entries ?? [])];
  const rows = all.filter((one) =>
    `${one.title} ${one.licenseId ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <SystemDialog title="许可与来源" onClose={onClose}>
      <ResourceState {...state} retry={() => void state.reload()} />
      <CollectionShell
        title="随包许可"
        query={query}
        onQuery={setQuery}
        layout="rows"
        status={rows.length ? 'ready' : 'no-results'}
        detail={
          detail
            ? {
                onBack: () => setDetail(undefined),
                content: (
                  <article>
                    <h2>{detail.title}</h2>
                    <p className={styles.hint}>
                      {detail.sourceLabel} · {detail.licenseId}
                    </p>
                    <div className={styles.reader}>{detail.text}</div>
                  </article>
                ),
              }
            : undefined
        }
      >
        {rows.map((one) => (
          <SettingsRow
            key={one.key}
            title={one.title}
            description={`${one.sourceLabel} · ${one.licenseId ?? '见许可正文'}`}
          >
            <ActionButton onClick={() => setDetail(one)}>阅读许可</ActionButton>
          </SettingsRow>
        ))}
      </CollectionShell>
      <Notice>
        品牌图形来自用户提供的梅莉品牌包。此处列出的字体文本已随界面分发；其他组件许可以实际发行清单为准。
      </Notice>
      {state.data?.issues.length ? (
        <p className={styles.hint}>部分组件的许可目录尚不可用，以上条目不代表完整发行许可清单。</p>
      ) : null}
    </SystemDialog>
  );
}
export function LogLocationsDialog({ onClose }: { onClose(): void }) {
  const state = useSystemResource<LogLocations>('diagnostics.log-locations');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const copy = async (key: string, path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(key);
      setError('');
    } catch {
      setError('复制未完成。可选中下方路径手动复制。');
    }
  };
  return (
    <SystemDialog title="日志位置" onClose={onClose}>
      <ResourceState {...state} retry={() => void state.reload()} />
      {error ? <p role="alert">{error}</p> : null}
      <SettingsGroup title="本机记录">
        {state.data?.locations.map((one) => (
          <SettingsRow
            key={one.key}
            title={one.key === 'daemon' ? '后台服务日志' : '本机诊断日志'}
            description={
              <span data-selectable>
                {one.path || '当前位置不可读取'}
                {one.available ? '' : ' · 暂无日志文件'}
              </span>
            }
          >
            {one.path && fileDialogInvoke(window) ? (
              <ActionButton
                onClick={() => {
                  void openDirectory(window, one.path!, true).catch((reason: unknown) =>
                    setError(
                      reason instanceof Error
                        ? reason.message
                        : '无法打开日志目录，请复制路径后重试。',
                    ),
                  );
                }}
              >
                打开目录
              </ActionButton>
            ) : null}
            <ActionButton
              disabled={!one.path}
              onClick={() => {
                if (one.path) {
                  void copy(one.key, one.path);
                }
              }}
            >
              {copied === one.key ? '已复制' : '复制路径'}
            </ActionButton>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <Notice>
        后台日志保留当前段与上一段，每段约5
        MiB，单条记录可能越界。系统壳日志位置需要桌面连接提供，不在此处迁移文件。
      </Notice>
    </SystemDialog>
  );
}
