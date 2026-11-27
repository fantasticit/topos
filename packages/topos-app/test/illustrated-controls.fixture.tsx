import 'antd/dist/reset.css';
import { Search as MagnifyingGlass } from '@topos/ui/icons.js';
import '@/shared/theme/tokens.css';
import { Button, Checkbox, Input, Progress, Slider, Switch } from '@topos/ui/controls.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { createRoot } from 'react-dom/client';
import { useLayoutEffect, useState } from 'react';
import { Radio, Tabs, Tooltip, message } from 'antd';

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
  const [visible, setVisible] = useState(true);
  const [notice, noticeHolder] = message.useMessage();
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
      {noticeHolder}
      <main
        style={{
          maxWidth: 860,
          margin: '0 auto',
          padding: 32,
          color: 'hsl(var(--foreground))',
          background: 'hsl(var(--card))',
          height: '100vh',
          overflowY: 'auto',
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
          <button onClick={() => setVisible(!visible)}>{visible ? '隐藏控件' : '显示控件'}</button>
        </nav>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaves(saves + 1);
          }}
          style={{
            display: visible ? 'grid' : 'none',
            gridTemplateColumns: 'minmax(0, 1fr)',
            gap: 20,
          }}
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
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Switch aria-label="自动整理上下文" defaultChecked />
            达到条件后自动整理上下文
          </label>
          <section style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <label>紧凑开关</label>
            <Switch size="small" aria-label="紧凑开关" defaultChecked />
            <Switch size="small" aria-label="禁用紧凑开关" disabled />
          </section>
          <Input
            aria-label="搜索快捷键"
            prefix={<MagnifyingGlass aria-hidden="true" />}
            placeholder="搜索快捷键"
          />
          <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button icon={<MagnifyingGlass />} onClick={() => setSaves(saves + 1)}>
              配置
            </Button>
            <Button
              type="primary"
              size="small"
              icon={<MagnifyingGlass />}
              onClick={() => setSaves(saves + 1)}
            >
              创建
            </Button>
            <Button loading>加载中</Button>
            <Tooltip title="配置此项能力">
              <Button onClick={() => void notice.success({ content: '设置已保存', duration: 0 })}>
                显示通知
              </Button>
            </Tooltip>
          </section>
          <Radio.Group
            defaultValue="date"
            options={[
              { label: '按日期', value: 'date' },
              { label: '按名称', value: 'name' },
            ]}
          />
          <Tabs
            items={[
              { key: 'overview', label: '概览', children: '当前项目' },
              { key: 'settings', label: '设置', children: '外观设置' },
            ]}
          />
          <Input.Search
            aria-label="搜索文件名称"
            allowClear
            enterButton="搜索"
            defaultValue="工作资料"
          />
          <div role="textbox" aria-label="任务描述" contentEditable suppressContentEditableWarning>
            输入任务描述
          </div>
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
          <section style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center' }}>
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
          <output role="status" data-verification-result style={{ overflowWrap: 'anywhere' }}>
            {JSON.stringify({ enabled, size, text, saves, checked })}
          </output>
        </form>
      </main>
    </SurfaceConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
