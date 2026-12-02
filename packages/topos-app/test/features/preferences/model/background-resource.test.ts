import { expect, it } from 'vitest';
import { backgroundResourceOf } from '@/features/preferences/model/background-resource.js';

it('背景只接受受限本机内容，视频必须有图片封面，不能把远程或脚本 URL 带进页面', () => {
  const image = 'data:image/png;base64,iVBORw==';
  expect(
    backgroundResourceOf([
      { id: 'one', kind: 'image', src: image, visibility: 20, blur: 2, playback: 'static' },
    ]),
  ).toMatchObject({ kind: 'image', src: image });
  expect(() =>
    backgroundResourceOf([
      {
        id: 'one',
        kind: 'image',
        src: 'javascript:alert(1)',
        visibility: 20,
        blur: 2,
        playback: 'static',
      },
    ]),
  ).toThrow();
  expect(() =>
    backgroundResourceOf([
      {
        id: 'two',
        kind: 'video',
        src: 'data:video/mp4;base64,AAAA',
        visibility: 20,
        blur: 2,
        playback: 'dynamic',
      },
    ]),
  ).toThrow();
  expect(backgroundResourceOf([])).toBe(null);
});

it('焦点拒绝非有限数及越界数据，旧资源仍可读取', () => {
  const resource = {
    id: 'focus',
    kind: 'image',
    src: 'data:image/webp;base64,AAAA',
    visibility: 50,
    blur: 0,
    playback: 'static',
  };
  expect(
    backgroundResourceOf([{ ...resource, focalPoint: { x: 0.7, y: 0.4 } }])?.focalPoint,
  ).toEqual({ x: 0.7, y: 0.4 });
  for (const x of [NaN, -0.1, 1.1]) {
    expect(() => backgroundResourceOf([{ ...resource, focalPoint: { x, y: 0.5 } }])).toThrow();
  }
});

it('平均亮度策略是可选扩展，未知策略拒收', () => {
  const resource = {
    id: 'local',
    kind: 'image',
    src: 'data:image/png;base64,iVBORw==',
    visibility: 100,
    blur: 0,
    playback: 'static',
  };
  expect(backgroundResourceOf([{ ...resource, contrastMode: 'average' }])?.contrastMode).toBe(
    'average',
  );
  expect(() => backgroundResourceOf([{ ...resource, contrastMode: 'unknown' }])).toThrow();
});
