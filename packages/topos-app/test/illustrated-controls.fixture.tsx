import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import { Button, Checkbox, Input, Progress, Slider, Switch } from '@topos/ui/controls.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { createRoot } from 'react-dom/client';
import { useLayoutEffect, useState } from 'react';

import { applyAppearance, DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { nativeSkinOf, NATIVE_SKIN } from '@/shared/theme/skin.js';

function Fixture() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  const [illustrated, setIllustrated] = useState(true);
  const [motion, setMotion] = useState<'system' | 'reduce'>('system');
  const [enabled, setEnabled] = useState(true);
  const [size, setSize] = useState(14);
  const [text, setText] = useState('项目资料');
  const [saves, setSaves] = useState(0);
  const [checked, setChecked] = useState(false);
  useLayoutEffect(() => {
    applyAppearance(
      document.documentElement,
      {
        ...DEFAULT_APPEARANCE,
        skin: illustrated ? (nativeSkinOf('native-rubber-hose') ?? NATIVE_SKIN) : NATIVE_SKIN,
        motion,
      },
      scheme,
    );
  }, [scheme, illustrated, motion]);
  return (
    <SurfaceConfigProvider scheme={scheme}>
      <main
        style={{
          maxWidth: 860,
          margin: '0 auto',
          padding: 32,
          color: 'hsl(var(--foreground))',
          background: 'hsl(var(--card))',
          minHeight: '100vh',
        }}
      >
        <h1>橡皮管动画</h1>
        <p>共享控件验收 · 保留中文操作与键盘路径</p>
        <nav style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBlock: 24 }}>
          <button onClick={() => setScheme(scheme === 'light' ? 'dark' : 'light')}>切换明暗</button>
          <button onClick={() => setIllustrated(!illustrated)}>切换主题</button>
          <button onClick={() => setMotion(motion === 'reduce' ? 'system' : 'reduce')}>
            切换动效
          </button>
          <button onClick={() => setEnabled(true)}>模拟状态回滚</button>
        </nav>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaves(saves + 1);
          }}
          style={{ display: 'grid', gap: 20 }}
        >
          <section
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 20,
            }}
          >
            <label htmlFor="smooth">字体平滑</label>
            <Switch id="smooth" aria-label="字体平滑" checked={enabled} onChange={setEnabled} />
          </section>
          <section
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 20,
            }}
          >
            <label>界面字号 {size}</label>
            <Slider
              aria-label="界面字号"
              min={12}
              max={22}
              step={2}
              value={size}
              onChange={setSize}
            />
          </section>
          <label>
            项目名称
            <Input
              aria-label="项目名称"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <Checkbox
            name="confirm"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          >
            保存这些偏好以便下次继续使用
          </Checkbox>
          <section
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <label>当前进度</label>
            <Progress percent={40} />
          </section>
          <section style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
            <Button type="primary" htmlType="submit">
              保存偏好
            </Button>
            <Button disabled type="primary">
              不可用操作
            </Button>
            <Switch aria-label="禁用开关" disabled />
          </section>
          <label>
            临时备注（非受控）
            <Input aria-label="临时备注" defaultValue="初始备注" />
          </label>
          <Checkbox name="uncontrolled-check" defaultChecked>
            保留临时选择
          </Checkbox>
          <Slider aria-label="临时字号" min={12} max={22} step={2} defaultValue={14} />
          <output role="status" data-verification-result>
            {JSON.stringify({ enabled, size, text, saves, checked })}
          </output>
        </form>
      </main>
    </SurfaceConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
