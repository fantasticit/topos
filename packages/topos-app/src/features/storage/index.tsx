import { useLayoutEffect, useMemo, useRef } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  defineSettingsPages,
  type SettingsPageContext,
} from '@/app/composition/settings-registry.js';
import { createStoragePort, type StorageCall } from './data/storage-port.js';
import { StorageCenter } from './ui/StorageCenter.js';
export function useStorageSettingsPages(
  call: StorageCall | undefined,
  connectionKey: object | undefined,
) {
  const latest = useRef(call);
  useLayoutEffect(() => {
    latest.current = call;
  }, [call]);
  const connected = call !== undefined;
  return useMemo(() => {
    const port = connected
      ? createStoragePort((method, params) => {
          if (!latest.current) {
            return Promise.reject(new Error('后台服务尚未连接，请连接后重试。'));
          }
          return latest.current(method, params);
        }, connectionKey)
      : undefined;
    return defineSettingsPages([
      {
        id: 'storage',
        title: '存储空间',
        description: '数据与媒体保存在当前电脑。先查看范围，再决定清理内容。',
        group: 'data-security',
        keywords: ['目录', '缓存', '归档', '备份', '历史'],
        component: (context) => <StorageCenter {...context} port={port} />,
      },
      {
        id: 'auto-actions',
        title: '自动操作',
        description: '管理后台执行的归档政策与计划任务。',
        group: 'preferences',
        component: AutoActionsCenter,
      },
    ]);
  }, [connected, connectionKey]);
}
function AutoActionsCenter(context: SettingsPageContext) {
  return (
    <SettingsGroup title="自动操作">
      <SettingsRow title="自动归档" description="定期检查闲置任务；归档不删除任务历史。">
        <ActionButton onClick={() => context.navigate('storage', 'archive')}>归档设置</ActionButton>
      </SettingsRow>
      <SettingsRow
        title="计划任务"
        description="尚未提供可导航的计划任务入口。安装并启用相应能力后可在此管理。"
      >
        <ActionButton disabled>尚不可用</ActionButton>
      </SettingsRow>
    </SettingsGroup>
  );
}
