import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const appRoot = path.resolve(import.meta.dirname, '../..');
const composerRoot = path.join(appRoot, 'src/features/conversation/ui/composer');
const pluginRoot = path.resolve(appRoot, '../topos-plugin-desktop-pet');
const pluginEngineRoot = path.join(pluginRoot, 'src/browser/engine');

const formerAppModules = [
  'pet-clip-player.ts',
  'pet-clip-timeline.ts',
  'pet-director-ports.ts',
  'pet-director.ts',
  'pet-dom-surface.ts',
  'pet-effects.ts',
  'pet-gestures.ts',
  'pet-stage.ts',
  'pet-video-director.ts',
  'pet-video-player.ts',
  'pet-webgl-sampling.ts',
  'pet-webgl-shaders.ts',
  'pet-webgl-surface.ts',
] as const;

function sourceOf(root: string, file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}

describe('桌面宠物行为内核所有权', () => {
  it('App 不再定义播放器、编排器、舞台或画面实现', () => {
    expect(formerAppModules.filter((file) => existsSync(path.join(composerRoot, file)))).toEqual(
      [],
    );
  });

  it('插件内核不反向依赖 App 私有源码', () => {
    const leaks = readdirSync(pluginEngineRoot)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => {
        const source = sourceOf(pluginEngineRoot, file);
        return /@\/|topos-app|features\//u.test(source) ? [file] : [];
      });

    expect(leaks).toEqual([]);
  });

  it('独立窗口真实装配插件提供的图集与视频行为内核', () => {
    const atlasHook = sourceOf(composerRoot, 'use-pet-director.ts');
    const videoHook = sourceOf(composerRoot, 'use-pet-video-director.ts');
    const standalone = sourceOf(composerRoot, 'StandaloneDesktopPet.tsx');

    expect(atlasHook).toContain("from '@topos/plugin-desktop-pet/browser'");
    expect(atlasHook).toMatch(/new Pet(?:ClipPlayer|Director|WebglSurface)\b/u);
    expect(videoHook).toContain("from '@topos/plugin-desktop-pet/browser'");
    expect(videoHook).toMatch(/new PetVideo(?:Player|Director)\b/u);
    expect(standalone).toContain('<DesktopPet');
  });
});
