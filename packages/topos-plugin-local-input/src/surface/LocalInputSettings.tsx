import { useEffect, useState } from 'react';
import { Button, Drawer, Empty } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
export function LocalInputSettings({ client }: { client: PluginSurfaceClient }) {
  const [devices, setDevices] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const refresh = async () => {
    setStatus('loading');
    try {
      const value = (await client.callControl('local-input.readiness')) as { ready: boolean };
      setStatus(value.ready ? 'ready' : 'unavailable');
    } catch {
      setStatus('error');
    }
  };
  useEffect(() => {
    let active = true;
    void client
      .callControl('local-input.readiness')
      .then((value) => {
        if (active) {
          setStatus((value as { ready: boolean }).ready ? 'ready' : 'unavailable');
        }
      })
      .catch(() => {
        if (active) {
          setStatus('error');
        }
      });
    return () => {
      active = false;
    };
  }, [client]);
  const labels = {
    loading: '正在读取连接状态…',
    ready: '捕获端口已连接；快捷键与设备映射服务尚未提供。',
    unavailable: '本机输入端口未连接。快捷键不会注册后台动作。',
    error: '连接状态读取失败，请重试。',
  };
  return (
    <main className="q4-product">
      <p role={status === 'error' ? 'alert' : 'status'} className="q4-product-note">
        {labels[status]}
      </p>
      <SettingsGroup title="输入设备">
        <SettingsRow title="配件" description="查看外部输入设备的连接与映射状态。">
          <Button onClick={() => setDevices(true)}>管理配件</Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="快捷键" description="快捷键注册服务尚未连接，当前无法配置。">
        {['应用内语音输入', '全局听写', '截图', '停止浏览器操作'].map((title) => (
          <SettingsRow key={title} title={title}>
            <Button disabled>不可用</Button>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <Button onClick={() => void refresh()}>重新读取状态</Button>
      <Drawer open={devices} title="配件" size={420} onClose={() => setDevices(false)}>
        <Empty description="设备枚举与映射服务尚未连接" />
        <p className="q4-product-note">
          当前无法读取设备列表，不代表未连接物理设备。请继续使用设备原有操作。
        </p>
      </Drawer>
    </main>
  );
}
