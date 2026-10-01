/**
 * **首帧预涂用的那份本地缓存。**
 *
 * 它记的是"上一次真实绘制成什么样"，只在宿主首轮拉取还没回话的那一窗口里被读。
 * 因此这一份用例盯的全是**退路**：缺失、损坏、被清空、存储本身不让碰——每一种都
 * 必须安静地退回"没有提示"，让调用方走今天那条缺省。报错或抛出去的下场是白屏，
 * 而那比闪一下白更糟。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  FIRST_PAINT_KEY,
  readFirstPaintHint,
  writeFirstPaintHint,
} from '@/app/bootstrap/first-paint.js';

interface Cell {
  value: string | null;
}

const READER_SURFACE = { id: 'reader', title: '资料阅读', icon: 'book-open' } as const;
const AUTOMATION_SURFACE = {
  id: 'automation',
  title: '定时任务',
  icon: 'calendar-clock',
} as const;

function storageOf(cell: Cell) {
  return {
    getItem: () => cell.value,
    setItem: (_key: string, next: string) => {
      cell.value = next;
    },
  };
}

function hostileStorage() {
  return {
    getItem: (): string | null => {
      throw new Error('存储不可用');
    },
    setItem: (): void => {
      throw new Error('存储不可用');
    },
  };
}

afterEach(() => {
  localStorage.clear();
});

describe('读', () => {
  it('记下的那一份原样读回来', () => {
    const cell: Cell = { value: null };
    writeFirstPaintHint(
      {
        scheme: 'dark',
        surfaces: [READER_SURFACE, AUTOMATION_SURFACE],
        petVisible: true,
        selectedPetId: 'mai-senpai',
        petScale: 2,
      },
      storageOf(cell),
    );
    expect(readFirstPaintHint(storageOf(cell))).toEqual({
      scheme: 'dark',
      surfaces: [READER_SURFACE, AUTOMATION_SURFACE],
      petVisible: true,
      selectedPetId: 'mai-senpai',
      petScale: 2,
    });
  });

  it('旧缓存没有桌宠字段时保持兼容', () => {
    expect(
      readFirstPaintHint(
        storageOf({ value: JSON.stringify({ scheme: 'dark', surfaces: [READER_SURFACE] }) }),
      ),
    ).toEqual({ scheme: 'dark', surfaces: [READER_SURFACE] });
  });

  it('损坏的桌宠字段逐项丢弃，不影响其余首帧提示', () => {
    expect(
      readFirstPaintHint(
        storageOf({
          value: JSON.stringify({
            scheme: 'dark',
            surfaces: [READER_SURFACE],
            petVisible: 'true',
            selectedPetId: 7,
            petScale: '2',
          }),
        }),
      ),
    ).toEqual({ scheme: 'dark', surfaces: [READER_SURFACE] });
  });

  it('没记过就没有提示', () => {
    expect(readFirstPaintHint(storageOf({ value: null }))).toBeUndefined();
  });

  it('内容损坏就没有提示，不抛', () => {
    expect(readFirstPaintHint(storageOf({ value: '{这不是 JSON' }))).toBeUndefined();
  });

  it('配色档不认识就没有提示——半份提示比没有更危险', () => {
    expect(
      readFirstPaintHint(storageOf({ value: JSON.stringify({ scheme: 'sepia', surfaces: [] }) })),
    ).toBeUndefined();
  });

  it('入口那一格不是数组时当作空表，配色仍然算数', () => {
    expect(
      readFirstPaintHint(storageOf({ value: JSON.stringify({ scheme: 'dark', surfaces: 7 }) })),
    ).toEqual({ scheme: 'dark', surfaces: [] });
  });

  it('入口表里的旧字符串和残缺对象逐个丢掉', () => {
    expect(
      readFirstPaintHint(
        storageOf({
          value: JSON.stringify({
            scheme: 'light',
            surfaces: ['legacy-entry', READER_SURFACE, { id: 'broken' }, null],
          }),
        }),
      ),
    ).toEqual({ scheme: 'light', surfaces: [READER_SURFACE] });
  });

  it('存储本身不让碰就没有提示，不抛', () => {
    expect(readFirstPaintHint(hostileStorage())).toBeUndefined();
  });
});

describe('写', () => {
  it('存储本身不让碰时静静吞掉', () => {
    expect(() => {
      writeFirstPaintHint({ scheme: 'dark', surfaces: [] }, hostileStorage());
    }).not.toThrow();
  });

  it('缺省走浏览器的 localStorage，键与引导脚本读的是同一个', () => {
    writeFirstPaintHint({
      scheme: 'dark',
      surfaces: [READER_SURFACE],
      petVisible: false,
      selectedPetId: 'mai-senpai',
      petScale: 4,
    });
    expect(JSON.parse(localStorage.getItem(FIRST_PAINT_KEY) ?? 'null')).toEqual({
      scheme: 'dark',
      surfaces: [READER_SURFACE],
      petVisible: false,
      selectedPetId: 'mai-senpai',
      petScale: 4,
    });
  });
});

describe('键', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('带着版本号——换了形状就该换一个键，而不是让旧内容被当成新形状读', () => {
    expect(FIRST_PAINT_KEY.endsWith('.v2')).toBe(true);
  });
});
