import { describe, expect, it, vi } from 'vitest';

import {
  PetGestures,
  type PetGestureHost,
} from '@/features/conversation/ui/composer/pet-gestures.js';
import {
  FakePetClock,
  FakePetStage,
} from '@/../test/features/conversation/ui/composer/pet-test-doubles.js';

function setup() {
  const clock = new FakePetClock();
  const stage = new FakePetStage({ x: 500, y: 0 }, { minX: 0, maxX: 1000, minY: -400, maxY: 0 });
  const host = {
    onPress: vi.fn(),
    onTap: vi.fn(),
    onDragStart: vi.fn(),
    onThrow: vi.fn(),
    onLanded: vi.fn(),
    onCancelled: vi.fn(),
    onStroke: vi.fn(),
    canStroke: () => true,
  } satisfies PetGestureHost;
  const onDoubleTap = vi.fn();
  const gestures = new PetGestures(
    { stage, clock, reducedMotion: false, onSquash: vi.fn(), onDoubleTap },
    host,
  );
  const tap = (x = 10, y = 10) => {
    gestures.pointerDown({ x, y });
    gestures.pointerUp();
  };
  return { clock, host, onDoubleTap, gestures, tap };
}

describe('双击识别', () => {
  it('点一下、小幅拖动、再很快点一下：中间的拖拽让上一次点击作废，不算双击', () => {
    const { clock, host, onDoubleTap, gestures, tap } = setup();
    tap();
    clock.advance(50);
    gestures.pointerDown({ x: 10, y: 10 });
    gestures.pointerMove({ x: 18, y: 10 });
    expect(host.onDragStart).toHaveBeenCalledOnce();
    gestures.pointerUp();
    clock.advance(50);
    tap(18, 10);
    expect(onDoubleTap).not.toHaveBeenCalled();
    expect(host.onTap).toHaveBeenCalledTimes(2);
  });

  it('点一下之后按下被系统取消：再点一下不算双击', () => {
    const { clock, onDoubleTap, gestures, tap } = setup();
    tap();
    clock.advance(50);
    gestures.pointerDown({ x: 10, y: 10 });
    gestures.pointerCancel();
    clock.advance(50);
    tap();
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('两下紧挨着就是双击：第二下交还动作链而不是再回应', () => {
    const { clock, host, onDoubleTap, tap } = setup();
    tap();
    clock.advance(100);
    tap(14, 12);
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(host.onTap).toHaveBeenCalledOnce();
    expect(host.onCancelled).toHaveBeenCalledOnce();
  });
});
