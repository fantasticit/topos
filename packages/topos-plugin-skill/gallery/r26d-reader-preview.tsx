import { createRoot } from 'react-dom/client';
import { ActionButton } from '@topos/ui/v6.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { SkillReaderPage } from '../src/surface/SkillReaderPage.js';
import type { LibraryCall } from '../src/surface/library-client.js';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/design-language.css';
import '@topos/ui/shared/ui/markdown.css';
import '../src/surface/skill-catalog.css';
import '../src/surface/skill-hub.css';

/** 只读视觉夹具，不调用宿主或修改技能正文。 */
const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const body = await fetch(
  new URL('../assets/skills/create-topos-plugin/SKILL.md', import.meta.url),
).then((reply) => reply.text());
const call: LibraryCall = async function call<T>(method: string) {
  if (method === 'skill.document.list') {
    return { main: 'SKILL.md', files: [{ path: 'SKILL.md', bytes: body.length }] } as T;
  }
  if (method === 'skill.document.read') {
    return { path: 'SKILL.md', revision: 'preview', body, editable: false } as T;
  }
  return {} as T;
};
createRoot(document.getElementById('root')!).render(
  <SurfaceConfigProvider scheme={scheme} button={{ autoInsertSpace: false }}>
    <SkillReaderPage
      item={{
        name: 'preview',
        displayName: '插件开发',
        description: '创建符合扩展协议的插件。',
        resource: { kind: 'local', origin: 'builtin', name: 'preview' },
      }}
      call={call}
      guard={{ current: (next) => next() }}
      sources={null}
      onClose={() => undefined}
      actions={
        <>
          <ActionButton>创建本地副本</ActionButton>
          <ActionButton emphasis="primary">在对话中使用</ActionButton>
        </>
      }
    />
  </SurfaceConfigProvider>,
);
