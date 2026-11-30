import { useEffect, useId, useState } from 'react';
import { Drawer } from 'antd';
import type { SurfaceReport } from '@topos/plugin-contract';
import { windowEdits } from '@/shared/ui/window-edit-state.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 同一编辑抽屉承载贡献内容，关闭和窗口导航都尊重内容所有者的检查点。 */
export function SurfaceDrawer(props: {
  surface: PluginCatalogSurface;
  title: string;
  input: Readonly<Record<string, unknown>>;
  bridge: HostBridge | undefined;
  appearance?: AppearancePlatformPort | undefined;
  workspaceId: string;
  sessionId?: string | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const [checkpoint, setCheckpoint] = useState<SurfaceReport>({});
  const [notice, setNotice] = useState('');
  const editId = useId();
  useEffect(() => {
    windowEdits.update(editId, checkpoint.dirty === true, checkpoint.pendingWrites ?? 0, {
      navigation: { active: () => props.open, focus: () => undefined },
    });
    return () => windowEdits.remove(editId);
  }, [editId, checkpoint.dirty, checkpoint.pendingWrites, props.open]);
  const close = () => {
    if (checkpoint.dirty || checkpoint.composing || (checkpoint.pendingWrites ?? 0) > 0) {
      setNotice('更改尚未保存，请等待保存完成或在内容区重试。');
      return;
    }
    setNotice('');
    props.onClose();
  };
  return (
    <Drawer
      title={props.title}
      styles={{ header: { padding: '16px 24px' }, body: { padding: 24 } }}
      closable={{ placement: 'end' }}
      open={props.open}
      onClose={close}
      size={448}
      destroyOnHidden={false}
    >
      {notice ? <p role="alert">{notice}</p> : null}
      <PluginSurfaceHost
        active
        visible={props.open}
        coversWorkbar
        surface={props.surface}
        onReport={(report) => setCheckpoint((previous) => ({ ...previous, ...report }))}
        onDismiss={() => {
          close();
          return true;
        }}
        bridge={props.bridge}
        appearance={props.appearance}
        workspace={{ id: props.workspaceId, name: '' }}
        panelInput={props.input}
        {...(props.sessionId
          ? { conversation: { sessionId: props.sessionId, title: props.title, pulse: 0 } }
          : {})}
      />
    </Drawer>
  );
}
