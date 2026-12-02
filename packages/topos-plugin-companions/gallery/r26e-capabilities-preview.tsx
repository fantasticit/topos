import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { CapabilitySettings } from '../src/surface/CapabilitySettings.js';
import { createPort } from '../src/surface/port.js';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/design-language.css';

/** 真实组件与主题的独立验收夹具；示意目录只读，不保存用户配置。 */
const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const port = createPort(
  {
    call: async () => null,
    callControl: async () => [
      { id: 'Read', name: '读取文件', available: true, toolNames: ['Read'] },
      { id: 'Bash', name: '执行命令', available: true, toolNames: ['Bash'] },
      {
        id: 'Write',
        name: '写入文件',
        available: false,
        toolNames: ['Write'],
        unavailableReason: '全局设置中已关闭，请先在全局启用。此处不会覆盖全局设置。',
      },
    ],
    onLocation: () => () => undefined,
  },
  'preview',
);
function Preview() {
  const [tools, setTools] = useState<string[] | null>(query.has('custom') ? ['Read'] : null);
  return (
    <main style={{ maxWidth: 820, padding: 32, margin: 'auto' }}>
      <h1>伙伴能力</h1>
      <CapabilitySettings port={port} tools={tools} onChange={setTools} />
    </main>
  );
}
createRoot(document.getElementById('root')!).render(
  <SurfaceConfigProvider scheme={scheme} button={{ autoInsertSpace: false }}>
    <Preview />
  </SurfaceConfigProvider>,
);
