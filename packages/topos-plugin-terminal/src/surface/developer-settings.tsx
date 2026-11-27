import { useState } from 'react';
import { Button, Select } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  mountOwner,
  useOperation,
  useResource,
  Feedback,
  type Scope,
  type PluginSurfaceClient,
} from './surface-basis.js';
interface Preferences {
  document: { revision: number; value: { shellId: string } } | null;
  shells: { id: string; command: string }[];
}
export function DeveloperSettings({ client }: Scope) {
  const [shell, setShell] = useState<string>();
  const data = useResource(
    async () => (await client.callControl('terminal.preferences.read')) as Preferences,
    [client],
  );
  const operation = useOperation();
  const current = shell ?? data.value?.document?.value.shellId ?? 'auto';
  const shells = data.value?.shells ?? [];
  const options = [
    { value: 'auto', label: '自动选择' },
    ...shells.map((one) => ({ value: one.id, label: one.id })),
  ];
  if (!options.some((one) => one.value === current)) {
    options.push({ value: current, label: '原 Shell（当前不可用）' });
  }
  return (
    <>
      <Feedback error={data.error || operation.error} loading={data.loading} retry={data.reload} />
      <SettingsGroup title="终端">
        <SettingsRow
          title="默认 Shell"
          description="仅列出本机已安装的 Shell；已打开的终端不受影响。"
        >
          <Select
            aria-label="默认 Shell"
            value={current}
            disabled={data.loading || operation.pending}
            options={options}
            onChange={(value: string) => setShell(value)}
          />
        </SettingsRow>
      </SettingsGroup>
      <Button
        disabled={!data.value || operation.pending}
        onClick={() =>
          void operation.run(async () => {
            await client.callControl('terminal.preferences.save', {
              shellId: current,
              expectedRevision: data.value!.document?.revision ?? 0,
            });
            setShell(undefined);
            data.reload();
          })
        }
      >
        保存偏好
      </Button>
      <p role="status">
        {data.value && shells.length === 0
          ? '未发现可用 Shell，请安装后重新读取。'
          : '代码智能与链接打开方式由各自的设置分区管理。'}
      </p>
    </>
  );
}
export const mountPluginSurface = (element: HTMLElement, client?: PluginSurfaceClient) =>
  mountOwner('developer-settings', DeveloperSettings, element, client, false);
