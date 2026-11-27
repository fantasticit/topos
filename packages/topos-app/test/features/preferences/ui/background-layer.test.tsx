import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BackgroundMedia } from '@/features/preferences/ui/BackgroundMedia.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';

const root = document.createElement('div');
root.id = 'root';
const stylesheet = document.createElement('style');

afterEach(() => {
  cleanup();
  root.remove();
  stylesheet.remove();
});

it('编译后的背景样式保持媒体与内容为相邻层，真实应用根位于媒体之上', () => {
  document.body.append(root);
  render(
    <>
      <main data-content-layer="true" />
      <BackgroundMedia
        resource={{
          id: 'image',
          kind: 'image',
          playback: 'static',
          visibility: 34,
          blur: 12,
          src: 'data:image/png;base64,iVBORw==',
        }}
        appearance={{ ...DEFAULT_APPEARANCE, scheme: 'light' }}
        onError={vi.fn()}
      />
    </>,
    { container: root },
  );
  const media = document.querySelector('img')!.parentElement!;
  const filename = resolve('src/features/preferences/ui/preferences-v6.module.css');
  // Vite 编译在 Node 子进程完成，背景类名对齐 Vitest 的占位名；其余局部标识仍改名。
  stylesheet.textContent = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { preprocessCSS, resolveConfig } from 'vite';
       import { readFile } from 'node:fs/promises';
       const filename = process.argv[1];
       const config = await resolveConfig({ configFile: false, css: { modules: {
         generateScopedName: (name) => name === 'background' ? process.argv[2] : 'scoped_' + name,
       } } }, 'serve');
       const result = await preprocessCSS(await readFile(filename, 'utf8'), filename, config);
       process.stdout.write(result.code);`,
      filename,
      media.className,
    ],
    { encoding: 'utf8' },
  );
  document.head.append(stylesheet);

  expect(media.parentElement).toBe(root.parentElement);
  expect(media.contains(root)).toBe(false);
  expect(root.querySelector('[data-content-layer]')).not.toBeNull();
  const contentStyle = getComputedStyle(root);
  const mediaStyle = getComputedStyle(media);
  expect(mediaStyle.position).toBe('fixed');
  expect(contentStyle.position).toBe('relative');
  expect(Number(contentStyle.zIndex)).toBeGreaterThan(Number(mediaStyle.zIndex));
  expect(Number(contentStyle.opacity || 1)).toBe(1);
  expect(['', 'none']).toContain(contentStyle.filter);
  expect(['', 'none']).toContain(contentStyle.getPropertyValue('backdrop-filter'));
});
