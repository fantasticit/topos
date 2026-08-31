import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi, owner } from '@topos/plugin-skill/ui';
import { createUiAppearance } from '@/ui-appearance.js';
import { initialState } from '@/app-state.js';
import 'antd/dist/reset.css';
import '@/tokens.css';
import '@/antd-button.css';

// 真实插件公开入口，只有目录数据在内存中；不访问用户配置、技能或会话。
const registry = createUiExtensionRegistry();
await registry.activate(owner, activateUi);
const contribution = registry.list('panes.tab', 'root')[0]!;
const state = initialState();
const appearance = createUiAppearance(state, () => undefined);
const skills = ['research', 'writing', 'analysis'].map((name, index) => ({
  name,
  description: '用于验证技能目录布局、搜索与来源筛选的测试条目。',
  origin: index === 0 ? undefined : 'user',
}));

function geometry() {
  const tools = document.querySelector('[data-skill-pane] [data-catalog-tools]')!;
  const notice = document.querySelector('[data-dormant-skills]')!;
  const search = tools.querySelector('.ant-input-affix-wrapper')!;
  const box = tools.getBoundingClientRect();
  const input = search.getBoundingClientRect();
  const gridGap = tools.nextElementSibling!.getBoundingClientRect().top - box.bottom;
  const noticeGap = box.top - notice.getBoundingClientRect().bottom;
  const controls = [...tools.querySelectorAll('button, .ant-input-affix-wrapper, .ant-select')];
  const contained = controls.every((node) => {
    const rect = node.getBoundingClientRect();
    return rect.left >= box.left - 1 && rect.right <= box.right + 1;
  });
  return {
    result:
      gridGap >= 12 && noticeGap >= 12 && input.width <= 360 && contained ? 'passed' : 'failed',
    gridGap,
    noticeGap,
    searchWidth: input.width,
    contained,
  };
}

function Fixture() {
  const node = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(840);
  const [dark, setDark] = useState(false);
  const [result, setResult] = useState('pending');
  useEffect(() => {
    const handle = contribution.mount(
      node.current!,
      { workspaceId: 'fixture' },
      {
        owner,
        services: {
          appearance,
          control: {
            call: async (method) => (method.endsWith('.dormant') ? { count: 62 } : skills),
          },
        },
      },
    );
    return () => {
      if (typeof handle === 'function') {
        handle();
      } else {
        handle?.dispose();
      }
    };
  }, []);
  return (
    <div style={{ padding: 16 }}>
      <p>纯内存目录验收：选择容器宽度后检查布局，可搜索和筛选。</p>
      {[320, 375, 768, 840, 1024].map((size) => (
        <button key={size} onClick={() => setWidth(size)}>
          {size}
        </button>
      ))}
      <button
        onClick={() => {
          setDark(!dark);
          document.documentElement.dataset.scheme = dark ? 'light' : 'dark';
          appearance.update({ ...state, scheme: dark ? 'light' : 'dark' });
        }}
      >
        切换外观
      </button>
      <button onClick={() => setResult(JSON.stringify(geometry()))}>检查布局</button>
      <output data-layout-result>{result}</output>
      <div ref={node} style={{ width, maxWidth: '100%', marginTop: 24 }} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
