import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@topos/plugin-wiki/surface/index.js';
import { antdTheme } from '@/shared/theme/antd-theme';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/antd-button.css';

document.documentElement.dataset.scheme =
  new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

const snapshot = buildWikiSnapshot([
  {
    path: 'gen/index.md',
    text: '# 研究工作台\n\n这是一份用于界面验证的合成知识库。阅读概念，追溯资料，沿着关联继续探索。\n\n## 从这里开始\n\n- [[knowledge|知识如何积累]]：从零散资料到持续维护的理解。\n- [[sources|可追溯的来源]]：每一个结论都应该指向证据。\n- [[questions|值得继续研究的问题]]：把未知变成下一轮工作的起点。\n\n## 阅读与维护\n\n知识页面由 AI 维护。阅读过程中发现遗漏或矛盾，可以围绕页面提问，把补充内容沉淀回知识库。\n\n> 页面链接表达概念关系；原始资料保留证据；整理记录呈现变化。',
  },
  {
    path: 'gen/knowledge.md',
    text: '# 知识如何积累\n\n持续维护的知识库，让每次阅读都成为下一次探索的基础。\n\n## 从资料到理解\n\n原始资料保留原貌，知识页面表达经过整理的理解。新增资料可能补充已有页面，也可能改变之前的结论。\n\n这需要[[sources|可追溯的来源]]，也需要持续记录[[questions|未解决的问题]]。\n\n## 来源\n\n[研究笔记](../raw/research-notes.md)',
  },
  {
    path: 'gen/sources.md',
    text: '# 可追溯的来源\n\n判断一个结论是否可靠，需要回到原始资料。\n\n与[[knowledge|知识积累]]结合，保留引用能够让审阅更具体。\n\n[研究笔记](../raw/research-notes.md)',
  },
  {
    path: 'gen/questions.md',
    text: '# 值得继续研究的问题\n\n- 如何识别[[knowledge|知识页面]]中已经过时的结论？\n- [[sources|来源资料]]发生冲突时，应该保留哪些信息？\n- [[evidence-quality|证据质量]]如何评估？',
  },
  { path: 'gen/log.md', text: '# 整理记录\n\n合成示例：建立概念页面与交叉引用。' },
  { path: 'SCHEMA.md', text: '# 整理约定\n\n一个主题一页，保留来源链接。' },
  {
    path: 'raw/research-notes.md',
    text: '# 研究笔记\n\n此文档为合成示例资料，仅用于验证知识库阅读界面。',
  },
]);
function Preview() {
  const dark = new URLSearchParams(location.search).get('theme') === 'dark';
  const [prompt, setPrompt] = useState('');
  return (
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <div
        data-scheme={dark ? 'dark' : 'light'}
        style={{
          background: 'hsl(var(--card))',
          color: 'hsl(var(--foreground))',
          minHeight: '100vh',
          padding: '24px',
        }}
      >
        <h1>知识库</h1>
        <p>界面预览 · 合成示例资料</p>
        <WikiPane
          workspaceId="research"
          workspaces={[{ id: 'research', name: '研究工作区' }]}
          onWorkspace={() => undefined}
          onCompose={setPrompt}
          port={{
            snapshot,
            loading: false,
            error: undefined,
            refresh: () => undefined,
            // 预览里这两条只做样子：真实实现在宿主那一侧，这里只为把「更多」菜单画出来。
            remove: async () => undefined,
            rename: async (path, name) => [...path.split('/').slice(0, -1), name].join('/'),
          }}
        />
        {prompt === '' ? null : <pre>{prompt}</pre>}
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
