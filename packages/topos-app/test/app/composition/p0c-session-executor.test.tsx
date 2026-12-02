/**
 * P0-C / H01：会话有执行者身份时，会话头换成执行者（品牌图标 + 名字），人设身份连同它的附属行为
 * 一并让位（用户裁决 D1）；品牌图标查不到时只显示名字，不放占位图标（D4）。
 *
 * 只用中性夹具：示例身份、示例执行者与不透明种子。断言数据属性、元素有无与字段值，不断言文案和颜色。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSessionPresentation } from '@topos/plugin-contract';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { inspectorKindOf } from '@/app/composition/inspector-visibility.js';
import { personaIdentityOf } from '@/app/composition/session-persona.js';
import type { AppState } from '@/app/composition/app-state.js';
import { sessionPresentationOf } from '@/platform/host/contracts/session-presentation.js';

afterEach(cleanup);

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
const identity = { name: '示例身份' };
const executor = { name: '示例执行者', brand: 'seed-a' };

function header(presentation: PluginSessionPresentation | undefined, icons = new Map()) {
  const state = {
    route: 'transcript',
    workspaceId: 'w1',
    currentSessionId: 's1',
  } as unknown as AppState;
  return render(
    <BrandIconProvider icons={icons}>
      <WorkspaceHeader
        connected
        identityHost={{ catalog: [], bridge: undefined, appearance: undefined }}
        current={{ sessionId: 's1', workspaceId: 'w1', presentation }}
        navigation={{ state }}
        inspectorOpen={false}
        onToggleInspector={vi.fn()}
        overlayActions={[
          {
            id: 'fixture-overlay',
            title: '示例面板',
            icon: 'package',
            open: false,
            onToggle: vi.fn(),
          },
        ]}
      />
    </BrandIconProvider>,
  );
}

describe('会话展示解析', () => {
  it('执行者身份闭合解析，无效时丢弃', () => {
    expect(sessionPresentationOf({ executor })?.executor).toEqual(executor);
    expect(sessionPresentationOf({ executor: { name: '' } })).toBeUndefined();
    expect(sessionPresentationOf({ executor: { name: '示例执行者', brand: 7 } })).toBeUndefined();
  });
});

describe('人设身份的唯一判据', () => {
  it('执行者在场时人设身份让位，检查器走普通档', () => {
    expect(personaIdentityOf({ identity })).toEqual(identity);
    expect(personaIdentityOf({ identity, executor })).toBeUndefined();
    expect(inspectorKindOf({ presentation: { identity } })).toBe('identity');
    expect(inspectorKindOf({ presentation: { identity, executor } })).toBe('standard');
  });
});

describe('会话头执行者身份（H01）', () => {
  it('有执行者时渲染执行者身份栏，按品牌种子取图，人设身份栏不出现', () => {
    const view = header({ identity, executor }, new Map([['seed-a', { src: ICON }]]));
    const bar = view.container.querySelector('[data-session-executor]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('data-session-executor-brand')).toBe(executor.brand);
    expect(bar?.querySelector('[data-brand-icon]')?.getAttribute('src')).toBe(ICON);
    expect(bar?.textContent).toBe(executor.name);
    expect(view.container.querySelector('[data-session-identity]')).toBeNull();
  });

  it('品牌种子查不到时只显示名字，不放占位图标', () => {
    const view = header({ executor });
    const bar = view.container.querySelector('[data-session-executor]');
    expect(bar).not.toBeNull();
    expect(bar?.querySelector('img, svg')).toBeNull();
    expect(bar?.textContent).toBe(executor.name);
  });

  it('人设附属行为随之切换：执行者在场时工作栏不再隐藏任务工具', () => {
    const persona = header({ identity });
    expect(persona.container.querySelector('[data-session-identity]')).not.toBeNull();
    expect(persona.container.querySelector('[aria-label="打开示例面板"]')).toBeNull();
    cleanup();
    const engine = header({ identity, executor });
    expect(engine.container.querySelector('[aria-label="打开示例面板"]')).not.toBeNull();
  });

  it('没有执行者时维持现状：只有人设身份才画身份栏', () => {
    const view = header(undefined);
    expect(view.container.querySelector('[data-session-executor]')).toBeNull();
    expect(view.container.querySelector('[data-session-identity]')).toBeNull();
  });
});
