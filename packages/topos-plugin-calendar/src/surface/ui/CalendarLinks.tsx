import { useState, type ReactNode } from 'react';
import { Alert } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ExternalLinkProvider } from '@topos/ui/shared/ui/ExternalLinkProvider.js';

export function CalendarLinks({
  client,
  children,
}: {
  client: Pick<PluginSurfaceClient, 'call'>;
  children: ReactNode;
}) {
  const [error, setError] = useState('');
  const open = (url: string) => {
    setError('');
    void client.call('external.open', { url }).catch(() => {
      setError('无法打开会议链接。系统浏览器当前不可用，请检查默认浏览器设置后重试。');
    });
  };
  return (
    <ExternalLinkProvider open={open}>
      {error ? (
        <Alert type="error" showIcon title={error} closable onClose={() => setError('')} />
      ) : null}
      {children}
    </ExternalLinkProvider>
  );
}
