/**
 * 交互控件用 antd。自定义样式一旦写 `border: 0` / `border: none`，
 * hover 的 `border:` shorthand 会把 1px 加回来，盒模型抖一下。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(() => {
  cleanup();
});

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const uiSrcDir = path.resolve(srcDir, '../../topos-ui/src');

const CHROME_CSS = [
  'shared/ui/composer-menu.module.css',
  'features/launchpad/ui/asset-picker.module.css',
  'features/conversation/ui/transcript/process-card.module.css',
  'features/conversation/ui/composer/app-composer.module.css',
  'app/shell/nav-item.module.css',
  'shared/ui/sidebar.module.css',
  'shared/ui/picker.module.css',
  'features/conversation/ui/activity/team-board.module.css',
  'features/conversation/ui/requests/composer-answer.module.css',
];

/*
 * 这张表里的样式有一部分已经搬去 `@topos/ui`（本包只剩组件转出），按包内路径读会
 * ENOENT——**而那是"守的那份文件不在这儿了"，不是"这条规矩不用守了"**。先找本包，
 * 找不到就读取 `@topos/ui` 的同名源文件，两边都由这一条守。不能经 package exports
 * 解析：那条路落到可过期的 `dist`，会让源码已改坏时这条审计仍然全绿。
 */
function chromeCssPath(name: string): string {
  const local = path.join(srcDir, name);
  if (existsSync(local)) {
    return local;
  }
  return path.join(uiSrcDir, name);
}

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...tsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('antd 按钮 hover 不得改边框宽度', () => {
  it('全局覆盖把 hover 的 border shorthand 钉在同一组宽度变量上', () => {
    const css = readFileSync(path.join(srcDir, 'shared/theme/antd-button.css'), 'utf8');
    expect(css.includes('border-width: var(--ant-btn-border-width)')).toBe(true);
    expect(css.includes('--ant-btn-border-color-hover')).toBe(true);
  });

  it('套在 antd 按钮上的 chrome 样式不得写 border: 0 / none', () => {
    for (const name of CHROME_CSS) {
      const css = readFileSync(chromeCssPath(name), 'utf8');
      expect(/border:\s*(0|none)\b/.test(css), name).toBe(false);
    }
  });

  it('工作空间芯片仍是 antd 按钮', () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        workspaces={[{ id: 'w1', name: 'alpha' }]}
      />,
    );
    const pill = document.querySelector('[data-workspace-pick]');
    expect(pill?.className.includes('ant-btn')).toBe(true);
  });

  it('界面源码不再手写 button 或 textarea', () => {
    for (const file of tsxFiles(srcDir)) {
      /*
       * **先去注释再扫**，与本仓其余几条源码审计同一口径（`glass-tokens` /
       * `type-scale` 那几条开头都写着这一句）。
       *
       * 不去的话，一段解释「第三方把链接渲染成了 `<button>`，所以我们接管它」的注释
       * 会被判成违规——而它恰恰是**不用 button** 的理由。审计强度一个字没松：
       * JSX 不可能写在注释里。
       */
      const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(src.includes('<button'), file).toBe(false);
      expect(src.includes('<textarea'), file).toBe(false);
    }
  });
});
