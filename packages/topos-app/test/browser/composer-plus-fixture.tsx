import { useEffect, useMemo, useState } from 'react';
import type { UiServicesFactory } from '@topos/ui-extension';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { antdTheme } from '@/antd-theme.js';
import { ComposerPlus } from '@/ComposerPlus.js';
import { createUiAppearance } from '@/ui-appearance.js';
import { initialState } from '@/app-state.js';
import 'antd/dist/reset.css';
import '@/tokens.css';
import '@/antd-button.css';

// 只使用内存目录，复用真实宿主和插件；不读写任何用户配置或会话。
const state = initialState();
const appearance = createUiAppearance(state, () => undefined);
const skills = Array.from({ length: 16 }, (_, index) => ({
  name: `skill-${index + 1}`,
  description: '用于验证技能选择器的长描述、搜索与滚动行为。',
}));

function checkGeometry(): string {
  const panel = document.querySelector('[data-skill-menu]');
  const categories = document.querySelector('[data-plus-menu]');
  const first = panel?.querySelector('[data-asset-id]');
  if (!panel || !categories || !first) {
    return 'failed:missing-content';
  }
  const box = panel.getBoundingClientRect();
  const anchor = categories.getBoundingClientRect();
  const row = first.getBoundingClientRect();
  const hit = document.elementFromPoint(row.left + row.width / 2, row.top + row.height / 2);
  const visible =
    box.width >= 240 &&
    box.height >= 80 &&
    box.top >= 0 &&
    box.right <= window.innerWidth &&
    box.bottom <= anchor.bottom + 1 &&
    first.contains(hit);
  return JSON.stringify({
    result: visible ? 'passed' : 'failed',
    width: box.width,
    height: box.height,
  });
}

function Fixture() {
  const [result, setResult] = useState('pending');
  const [selection, setSelection] = useState('');
  const [dark, setDark] = useState(false);
  const services = useMemo<UiServicesFactory>(
    () => () => ({
      appearance,
      control: { call: async () => skills },
      navigation: {
        insertReference: (reference) => setSelection(reference.id),
        compose: () => undefined,
        openRoute: () => undefined,
        openSettings: () => undefined,
      },
    }),
    [],
  );
  useEffect(() => {
    const stage = document.querySelector('[data-picker-stage]')!;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setResult(checkGeometry()));
    };
    const observer = new MutationObserver(check);
    observer.observe(stage, { childList: true, subtree: true });
    window.addEventListener('resize', check);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', check);
    };
  }, []);
  return (
    <div
      data-scheme={dark ? 'dark' : 'light'}
      style={{
        minHeight: '100vh',
        background: 'hsl(var(--background))',
        color: 'hsl(var(--foreground))',
      }}
    >
      <p>只读布局验收：打开添加 → 技能，自动检查布局；可搜索并选择条目。</p>
      <button
        onClick={() => {
          setDark(!dark);
          document.documentElement.dataset.scheme = dark ? 'light' : 'dark';
          appearance.update({ ...state, scheme: dark ? 'light' : 'dark' });
        }}
      >
        切换外观
      </button>
      <output data-layout-result>{result}</output>
      <output data-selected-skill>{selection}</output>
      <div data-picker-stage style={{ position: 'relative', height: 600 }}>
        <div style={{ position: 'absolute', left: 24, bottom: 24 }}>
          <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
            <ComposerPlus workspaceId="fixture" sessionId="session" uiServices={services} />
          </ConfigProvider>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
