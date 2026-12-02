import { describe, expect, it } from 'vitest';
import {
  restorePlacement,
  saveWindowPlacement,
  readWindowPlacement,
} from '@/native/window-placement.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';

const screen = { displayRef: 'display', x: 0, y: 24, width: 1920, height: 1056, scale: 1 };
describe('内容窗口位置', () => {
  it('按显示器和缩放恢复，拔屏后完整留在可用区域', () => {
    const stored = { ...screen, screen, x: 1400, y: 700, width: 1000, height: 720 };
    expect(
      restorePlacement(stored, [
        { ...screen, x: -2560, y: 48, width: 2560, height: 1392, scale: 2 },
      ]),
    ).toEqual({ x: -2000, y: 48, width: 2000, height: 1392 });
    const recovered = restorePlacement(stored, [
      { ...screen, displayRef: 'remaining', width: 1280, height: 696 },
    ]);
    expect(recovered).toEqual({ x: 280, y: 24, width: 1000, height: 696 });
    expect(restorePlacement(stored, [])).toBeNull();
    const secondary = { ...screen, x: 1920 };
    expect(
      restorePlacement({ ...stored, x: 2400, y: 100, screen: secondary }, [screen, secondary])?.x,
    ).toBe(2400);
  });
  it('原子保存真实几何并校验修订；非法几何不能覆盖上次记录', async () => {
    await withPreferenceHost(async (host) => {
      expect((await readWindowPlacement(host, 'surface')).placement).toBeNull();
      expect((await readWindowPlacement(host, 'toString')).placement).toBeNull();
      const placement = {
        x: 100,
        y: 100,
        width: 1000,
        height: 720,
        scale: 1,
        screen,
        displayRef: 'display',
      };
      const saved = await saveWindowPlacement(host, 'surface', 0, placement);
      expect(saved.revision).toBe(1);
      expect(saved.placement).toEqual(placement);
      await expect(
        saveWindowPlacement(host, 'surface', 0, { ...placement, x: 200 }),
      ).rejects.toThrow();
      await expect(
        saveWindowPlacement(host, 'surface', 1, { ...placement, width: -1 }),
      ).rejects.toThrow();
      expect((await readWindowPlacement(host, 'surface')).placement).toEqual(placement);
    });
  });
});
