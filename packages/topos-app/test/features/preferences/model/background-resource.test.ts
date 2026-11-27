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
