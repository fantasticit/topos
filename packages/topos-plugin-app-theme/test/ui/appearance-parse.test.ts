import { expect, it } from 'vitest';
import { asSkins } from '@/ui/appearance-parse';
import { snapTypeSize } from '@/ui/theme-model';
const skin = {
  id: 'custom',
  name: '主题',
  appearance: 'dark',
  colors: { accent: '#123456', secondary: '#234567', surface: '#000000', text: '#FFFFFF' },
};

it('无效目录或损坏条目不污染其余主题，必需字段逐项校验', () => {
  expect(asSkins(null)).toEqual([]);
  const invalid = [
    null,
    1,
    {},
    { ...skin, colors: null },
    { ...skin, id: 1 },
    { ...skin, name: null },
    { ...skin, appearance: 'auto' },
  ];
  for (const key of Object.keys(skin.colors)) {
    invalid.push({ ...skin, colors: { ...skin.colors, [key]: 1 } });
  }
  expect(asSkins([...invalid, skin])).toEqual([
    expect.objectContaining({ id: skin.id, hero: null, origin: 'user' }),
  ]);
});
it('排版附加字段逐项挑选，坏值不吞掉同组好值', () => {
  expect(
    asSkins([
      {
        ...skin,
        hero: 'data:image/png;base64,aA==',
        fonts: { sans: 'serif', mono: 'monospace' },
        typeScale: 1.2,
        radius: { card: 3, bad: 'bad' },
        tones: { warning: '#123456', bad: 5 },
      },
    ]),
  ).toEqual([
    expect.objectContaining({
      fonts: { sans: 'serif', mono: 'monospace' },
      typeScale: 1.2,
      radius: { card: 3 },
      tones: { warning: '#123456' },
    }),
  ]);
  for (const extra of [null, [], {}, { bad: false }]) {
    const [parsed] = asSkins([
      { ...skin, fonts: extra, typeScale: Infinity, radius: extra, tones: extra },
    ]);
    expect(parsed).not.toHaveProperty('fonts');
    expect(parsed).not.toHaveProperty('radius');
    expect(parsed).not.toHaveProperty('tones');
    expect(parsed).not.toHaveProperty('typeScale');
  }
  expect(asSkins([{ ...skin, fonts: { sans: 1, mono: 'monospace' } }])[0]?.fonts).toEqual({
    mono: 'monospace',
  });
  expect(snapTypeSize(NaN)).toBe(14);
  expect(snapTypeSize(100)).toBe(22);
  expect(snapTypeSize(-1)).toBe(12);
});
