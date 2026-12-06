import { describe, expect, it, vi } from 'vitest';

import {
  defaultAppOpenerOf,
  defaultAppPayloadOf,
  OPEN_WITH_DEFAULT_APP_COMMAND,
} from '@/platform/desktop/open-with-default-app.js';

describe('交给系统默认应用', () => {
  it('不在桌面壳里时没有这条能力', () => {
    expect(defaultAppOpenerOf({})).toBeUndefined();
  });

  it('名字与内容装成一段原始字节交给壳：4 字节大端长度、UTF-8 名字、内容', async () => {
    const invoke = vi.fn(() => Promise.resolve(null));
    const open = defaultAppOpenerOf({ __TAURI_INTERNALS__: { invoke } });
    await open?.({ name: '周报.xlsx', bytes: new Uint8Array([1, 2, 3]) });
    expect(invoke).toHaveBeenCalledTimes(1);
    const [command, body] = invoke.mock.calls[0] as unknown as [string, Uint8Array];
    expect(command).toBe(OPEN_WITH_DEFAULT_APP_COMMAND);
    expect(body).toBeInstanceOf(Uint8Array);
    const nameLength = new DataView(body.buffer, body.byteOffset).getUint32(0);
    expect(new TextDecoder().decode(body.slice(4, 4 + nameLength))).toBe('周报.xlsx');
    expect([...body.slice(4 + nameLength)]).toEqual([1, 2, 3]);
  });

  it('壳拒绝或找不到应用时把失败交回调用方', async () => {
    const open = defaultAppOpenerOf({
      __TAURI__: { core: { invoke: () => Promise.reject(new Error('no app')) } },
    });
    await expect(open?.({ name: 'a.pdf', bytes: new Uint8Array() })).rejects.toThrow();
  });

  it('编码与壳的拆包约定一致：名字长度按字节而非字符计', () => {
    const payload = defaultAppPayloadOf('报.pdf', new Uint8Array([9]));
    expect(new DataView(payload.buffer).getUint32(0)).toBe(
      new TextEncoder().encode('报.pdf').length,
    );
    expect(payload).toHaveLength(4 + 7 + 1);
  });
});
