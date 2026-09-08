import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { SkillCards } from '@/features/skill-catalog/ui/SkillCards.js';
import { SkillPicker } from '@/features/skill-catalog/ui/SkillPicker.js';
import { SkillAvatarProvider } from '@/features/skill-catalog/ui/SkillAvatar.js';
import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { slashPicks } from '@/features/skill-catalog/model/slash-picker.js';
import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
const scheme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
for (const element of [document.documentElement, document.body, document.getElementById('root')!]) {
  element.style.height = 'auto';
  element.style.overflow = 'visible';
}
const items = [
  {
    name: 'apple-notes',
    displayName: 'Apple 备忘录',
    description: '管理 Apple 备忘录',
    avatar: { workspaceId: 'preview', name: 'apple-notes', path: 'icon.png', revision: 'v1' },
  },
  {
    name: 'multi-search-engine',
    displayName: '多引擎搜索',
    description: '集成多个搜索引擎，无需 API',
  },
  {
    name: 'minimax-docx',
    displayName: 'Word 文档生成',
    description: 'Word 文档生成与编辑',
    avatar: { workspaceId: 'preview', name: 'minimax-docx', path: 'icon.svg', revision: 'v1' },
  },
];
const assets = assetsOf(items, [], 'preview');
const source = {
  read: async (ref: { name: string }) =>
    ref.name === 'apple-notes'
      ? {
          mediaType: 'image/png',
          bytes: btoa(
            String.fromCharCode(
              ...new Uint8Array(
                await (
                  await fetch(
                    new URL(
                      '../../topos-skills/assets/skills/apple-notes/_icon.png',
                      import.meta.url,
                    ),
                  )
                ).arrayBuffer(),
              ),
            ),
          ),
        }
      : {
          mediaType: 'image/svg+xml',
          bytes: btoa(
            await (
              await fetch(
                new URL('../../topos-skills/assets/skills/minimax-docx/_icon.svg', import.meta.url),
              )
            ).text(),
          ),
        },
};
const noop = () => undefined;
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 15)}>
    <SkillAvatarProvider source={source}>
      <style>{'[data-skill-menu], [data-slash-menu] { position: static; width: 100%; }'}</style>
      <main style={{ padding: 28, overflow: 'auto', minHeight: '100vh' }}>
        <h2>技能入口一致性 · 实现验收（示例数据）</h2>
        <SkillCards items={items} onOpen={noop} onUse={noop} />
        <section style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginTop: 32 }}>
          <div style={{ width: 320, maxWidth: '100%' }}>
            <h3>添加技能</h3>
            <SkillPicker skills={assets} query="" onQuery={noop} onPick={noop} onManage={noop} />
          </div>
          <div style={{ position: 'relative', minWidth: 280, flex: 1, height: 280 }}>
            <h3>输入框候选</h3>
            <SlashPicker
              items={slashPicks({ skills: assets, experts: [], needle: '' })}
              active={0}
              onHover={noop}
              onPick={noop}
            />
          </div>
        </section>
      </main>
    </SkillAvatarProvider>
  </ConfigProvider>,
);
