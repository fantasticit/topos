import { createPortal } from 'react-dom';
import { useConversationHeader } from '@/features/conversation/index.js';
import styles from './session-identity-header.module.css';
import { SurfaceDrawer } from './SurfaceDrawer.js';
import { useState } from 'react';
import { Button, Tooltip } from 'antd';
import { Settings2 } from '@topos/ui/icons.js';
import { IdentityAvatar } from '@topos/ui/v6.js';
import type { PluginSessionIdentity } from '@topos/plugin-contract';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';

/** 身份目标由贡献方声明；宿主只解析活动目录，不解释来源领域。 */
export function SessionIdentityHeader(props: {
  identity: PluginSessionIdentity;
  catalog: readonly PluginCatalogRow[];
  bridge: HostBridge | undefined;
  appearance: AppearancePlatformPort | undefined;
  workspaceId: string;
  sessionId: string;
}) {
  const header = useConversationHeader();
  const [open, setOpen] = useState(false);
  const settings = props.identity.settings;
  const surface = activeCatalogSurfaces(props.catalog, 'route').find(
    (one) => one.pluginId === settings?.pluginId && one.id === settings.surfaceId,
  );
  const lockup = (
    <span className={styles.lockup}>
      <IdentityAvatar name={props.identity.name} src={props.identity.avatar} size={24} />
      <span className={styles.name}>{props.identity.name}</span>
    </span>
  );
  return (
    <>
      <Button
        type="text"
        disabled={!surface}
        onClick={() => setOpen(true)}
        className={styles.title ?? ''}
        data-session-identity=""
      >
        {lockup}
      </Button>
      {surface && settings ? (
        <>
          {header.target
            ? createPortal(
                <Tooltip title={settings.title} trigger={['hover', 'focus']}>
                  <Button
                    type="text"
                    aria-label={settings.title}
                    icon={<Settings2 size={18} />}
                    onClick={() => setOpen(true)}
                  />
                </Tooltip>,
                header.target,
              )
            : null}
          <SurfaceDrawer
            surface={surface}
            title={settings.title}
            input={settings.input}
            bridge={props.bridge}
            appearance={props.appearance}
            workspaceId={props.workspaceId}
            sessionId={props.sessionId}
            open={open}
            onClose={() => setOpen(false)}
          />
        </>
      ) : null}
    </>
  );
}
