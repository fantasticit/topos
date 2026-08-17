import { describe, expect, it } from 'vitest';

import {
  initialState,
  listedExperts,
  listedSkills,
  matchingSkills,
  reduceApp,
  type LaunchpadAsset,
} from '@/app-state.js';
import { userSkinOf } from '@/skin.js';

const assets: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'alpha', workspaceId: 'w1', summary: 'slides' },
  { kind: 'skill', id: 'beta', workspaceId: 'w2' },
  { kind: 'expert', id: 'gamma', workspaceId: 'w1' },
];

describe('外观状态', () => {
  it('补丁只改给的字段，其余保持缺省', () => {
    const next = reduceApp(initialState(), {
      type: 'appearance',
      appearance: { font: 'Menlo, monospace', typeSize: 12 },
    });
    expect([next.font, next.typeSize, next.skin.id]).toEqual(['Menlo, monospace', 12, 'native']);
  });

  it('选用用户皮肤会记下并切到它的深浅', () => {
    const skin = userSkinOf('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: {
        accent: '#E0B458',
        secondary: '#7A86D8',
        surface: '#171A2E',
        text: '#F0E6C8',
      },
    });
    const next = reduceApp(initialState(), { type: 'skin', skin });
    expect([next.skin.id, next.scheme, next.skins.map((entry) => entry.id)]).toEqual([
      skin.id,
      'dark',
      [skin.id],
    ]);
  });

  it('从宿主灌回的皮肤和字号会盖过缺省', () => {
    const skin = userSkinOf('data:image/png;base64,aa', {
      appearance: 'dark',
      colors: {
        accent: '#E0B458',
        secondary: '#7A86D8',
        surface: '#171A2E',
        text: '#F0E6C8',
      },
    });
    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [skin],
      appearance: { scheme: 'dark', typeSize: 12, skinId: skin.id },
    });
    expect([next.skin.id, next.scheme, next.typeSize]).toEqual([skin.id, 'dark', 12]);
  });

  it('宿主灌回原生风格 id 时能还原那一套', () => {
    const next = reduceApp(initialState(), {
      type: 'hydrate-appearance',
      skins: [],
      appearance: { skinId: 'native-paper' },
    });
    expect(next.skin.id).toBe('native-paper');
    expect(next.skin.origin).toBe('native');
  });
});

describe('技能清单', () => {
  it('列出全部技能，不按工作区裁，也不含专家', () => {
    expect(listedSkills(assets).map((item) => item.id)).toEqual(['alpha', 'beta']);
  });

  it('列出全部专家，不含技能', () => {
    expect(listedExperts(assets).map((item) => item.id)).toEqual(['gamma']);
  });

  it('按标识或摘要过滤', () => {
    const skills = listedSkills(assets);
    expect(matchingSkills(skills, 'BET').map((item) => item.id)).toEqual(['beta']);
    expect(matchingSkills(skills, 'sli').map((item) => item.id)).toEqual(['alpha']);
    expect(matchingSkills(skills, '').map((item) => item.id)).toEqual(['alpha', 'beta']);
  });
});

describe('应答出队', () => {
  it('按 requestId 从当前会话出队，不碰另一会话', () => {
    const pendingA = { id: 'pa', request: { type: 'input' as const, prompt: '?' } };
    const pendingB = { id: 'pb', request: { type: 'input' as const, prompt: '?' } };
    const next = reduceApp(
      {
        ...initialState(),
        currentSessionId: 'a',
        sessions: [
          { sessionId: 'a', workspaceId: 'w', phase: 'needs-input', pendingRequests: [pendingA] },
          { sessionId: 'b', workspaceId: 'w', phase: 'needs-input', pendingRequests: [pendingB] },
        ],
      },
      { type: 'answer', requestId: 'pa' },
    );
    expect(next.sessions.map((item) => item.pendingRequests.length)).toEqual([0, 1]);
  });
});
