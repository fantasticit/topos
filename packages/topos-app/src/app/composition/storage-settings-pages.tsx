import { useLayoutEffect, useMemo, useRef } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { defineSettingsPages, type SettingsPageContext } from '@/shared/lib/settings-page.js';
import { createStoragePort, type StorageCall } from '@/features/storage/data/index.js';
import { StorageCenter } from '@/features/storage/index.js';
export interface StorageSettingsLink {
  readonly id: string;
  readonly title: string;
  open(): void;
}
const NO_LINKS: readonly StorageSettingsLink[] = [];
export function useStorageSettingsPages(
  call: StorageCall | undefined,
  connectionKey: object | undefined,
  links: readonly StorageSettingsLink[] = NO_LINKS,
) {
  const latest = useRef(call);
  useLayoutEffect(() => {
    latest.current = call;
  }, [call]);
  const connected = call !== undefined;
  const port = useMemo(
    () =>
      connected
        ? createStoragePort((method, params) => {
            if (!latest.current) {
              return Promise.reject(new Error('后台服务尚未连接，请连接后重试。'));
            }
            return latest.current(method, params);
          }, connectionKey)
        : undefined,
    [connected, connectionKey],
  );
  // 页面类型只随连接变更；导航贡献更新不能卸载正在计量的页面。
  const StoragePage = useMemo(
    () =>
      function ConnectedStoragePage(context: SettingsPageContext) {
        return <StorageCenter {...context} port={port} />;
      },
    [port],
  );
  return useMemo(() => {
    return defineSettingsPages([
      {
        id: 'storage',
        title: '存储空间',
        description: '数据与媒体保存在当前电脑。先查看范围，再决定清理内容。',
        group: 'data-security',
        order: 40,
        keywords: ['目录', '缓存', '归档', '备份', '历史'],
        component: StoragePage,
      },
      {
        id: 'auto-actions',
        parent: 'task-management',
        title: '任务整理',
        description: '管理后台执行的归档政策与计划任务。',
        group: 'data-security',
        order: 90,
        component: (context) => <AutoActionsCenter {...context} links={links} />,
      },
    ]);
  }, [StoragePage, links]);
}
function AutoActionsCenter(
  context: SettingsPageContext & { links: readonly StorageSettingsLink[] },
) {
  return (
    <SettingsGroup title="任务整理">
      <SettingsRow title="自动归档" description="定期检查闲置任务；归档不删除任务历史。">
        <ActionButton onClick={() => context.navigate('storage', 'archive')}>归档设置</ActionButton>
      </SettingsRow>
      {context.links.length > 0 ? (
        context.links.map((link) => (
          <SettingsRow
            key={link.id}
            title={link.title}
            description="管理已启用能力提供的计划与执行规则。"
          >
            <ActionButton onClick={link.open}>管理</ActionButton>
          </SettingsRow>
        ))
      ) : (
        <SettingsRow
          title="计划任务"
          description="当前没有可用的计划任务入口。请启用相应插件后重新打开设置。"
        >
          <ActionButton disabled>尚不可用</ActionButton>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
