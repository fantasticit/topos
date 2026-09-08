import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { asAssets } from '@/features/skill-catalog/data/assets-parse.js';
import { createSkillAvatarSource } from '@/features/skill-catalog/data/skill-avatar-source.js';
import { SkillAvatarProvider } from '@/features/skill-catalog/ui/SkillAvatar.js';
import { openHostBridge, type HostBridge } from '@/platform/host/host-bridge.js';
import { discoverHostEndpoint } from '@/platform/host/host-endpoint.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';

const scheme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
document.body.style.background = 'hsl(var(--background))';
document.body.style.margin = '0';
document.body.style.overflow = 'auto';
document.body.style.fontFamily = 'var(--font)';
for (const element of [document.documentElement, document.body, document.getElementById('root')!]) {
  element.style.height = 'auto';
  element.style.overflow = 'visible';
}

async function connect() {
  const endpoint = await discoverHostEndpoint({});
  if (endpoint === undefined) {
    throw new Error('无法连接验收后台');
  }
  const bridge = await openHostBridge(endpoint);
  const workspaces = (await bridge.call('workspace.list')) as { id: string }[];
  if (!workspaces.some((one) => one.id === 'skill-preview')) {
    await bridge.call('workspace.create', { workspaceId: 'skill-preview', name: '技能验收' });
  }
  await bridge.call('workspace.select', { workspaceId: 'skill-preview' });
  return bridge;
}

function Preview() {
  const [state, setState] = useState<{ bridge: HostBridge; items: ListedAsset[] }>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    let bridge: HostBridge | undefined;
    void connect()
      .then(async (found) => {
        bridge = found;
        const items = asAssets(await found.call('skill.list', { workspaceId: 'skill-preview' }));
        setState({ bridge: found, items });
      })
      .catch((cause: unknown) => setError(String(cause)));
    return () => bridge?.close();
  }, []);
  if (state === undefined) {
    return <p>{error || '加载中'}</p>;
  }
  return (
    <ConfigProvider theme={antdTheme(scheme, 15)}>
      <SkillAvatarProvider source={createSkillAvatarSource(state.bridge)}>
        <main style={{ padding: 32 }} data-live-catalog="true" data-selected-skill={selected}>
          <ConnectorsPane
            defaultTab="skills"
            skills={state.items}
            onUseSkill={setSelected}
            onReadAsset={async (_kind, name) => {
              const result = (await state.bridge.call('skill.read', {
                workspaceId: 'skill-preview',
                name,
              })) as { body: string };
              return result.body;
            }}
          />
        </main>
      </SkillAvatarProvider>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
