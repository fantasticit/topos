/**
 * **附件上传的两条闸**：内联上限，以及走路径那条。
 *
 * ## 上限这条为什么非有不可
 *
 * 网页回退那条把整份文件读成 base64（+33%）塞进**一帧** JSON-RPC。实测在 Node 上
 * 一份 200 MB 的文件走这一圈是：`JSON.stringify` 单次同步 838 ms、常驻内存 1.8 GB。
 * 那句 `stringify` 跑在 webview 的**主线程**上——用户看到的就是界面完全不动，
 * 随后 webview 进程被系统按内存杀掉，整个壳重启。
 *
 * 而收的那一侧本来就有 32 MB 的单帧上限（`ws.ts`），超了直接关连接。也就是说这条路
 * 在撑死自己之前，本来也走不通。**唯一正确的做法是在读内容之前按 `size` 拦下来**，
 * 一个字节都不发——`maxInlineUploadBytes()` 这个数早就在协议层备好了，此前只有
 * 技能安装那条路用了它。
 *
 * ## 判据落在"有没有读"上
 *
 * 不是"发出去被拒了"，是**根本没读**：`readAsDataURL` 一旦调用，那几百 MB 就已经
 * 进过一次内存了，而卡死正是在那一步之后发生的。
 */
import { maxInlineUploadBytes } from '@topos/core/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  uploadAsMention,
  uploadPathAsMention,
} from '@/features/conversation/application/composer/attachment-upload.js';
import { oversizeUploadMessage } from '@/features/conversation/model/composer/attachments.js';
import { RpcError } from '@/platform/host/rpc-client.js';

function sized(name: string, size: number): File {
  const file = new File(['x'], name, { type: 'application/octet-stream' });
  // 真造一份几百 MB 只为量一个 size 太贵——判据本来就是 `size` 这一格。
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/**
 * **只监听、不替换**：`readAsDataURL` 仍旧是 jsdom 那个真实现，被拦下的那条路
 * 因此是真的没走，而不是走了一个假的。计数用它自己的调用记录。
 */
let read: { readonly mock: { readonly calls: readonly unknown[] } };
const readCalls = (): number => read.mock.calls.length;

beforeEach(() => {
  read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
});

describe('内联上传的天花板', () => {
  it('恰好顶到上限的放行，多一个字节的拒掉', () => {
    const limit = maxInlineUploadBytes();

    expect(oversizeUploadMessage('刚好.bin', limit, false)).toBeUndefined();
    expect(oversizeUploadMessage('多一个字节.bin', limit + 1, false)).toBeDefined();
  });

  /**
   * **两种情形下"下一步"不是同一件事**，所以话不能是同一句：桌面端还有回形针按钮
   * 那条路（走路径，与文件多大无关），网页端只能压缩或换桌面版。给同一句话必然有
   * 一头指向一个用户此刻执行不了的动作。
   *
   * 不断言文案本身（`topos/no-presentation-assertion`），断言的是**两句话不同**。
   */
  it('桌面端与网页端给的不是同一句话', () => {
    const over = maxInlineUploadBytes() + 1;

    const web = oversizeUploadMessage('大.bin', over, false);
    const desktop = oversizeUploadMessage('大.bin', over, true);

    expect(web).toBeDefined();
    expect(desktop).toBeDefined();
    expect(desktop).not.toBe(web);
  });
});

describe('超限时一个字节都不发', () => {
  it('超限的文件既不读也不上传', async () => {
    const upload = vi.fn();

    const outcome = await uploadAsMention(sized('巨大.bin', maxInlineUploadBytes() + 1), upload, {
      nativePicker: false,
    });

    expect(outcome.kind).toBe('refused');
    expect(readCalls()).toBe(0);
    expect(upload).not.toHaveBeenCalled();
  });

  it('上限之内的照常读、照常传——挡的是超限，不是"大"', async () => {
    const upload = vi.fn(async () => ({ path: 'uploads/正好.bin' }));

    const outcome = await uploadAsMention(sized('正好.bin', maxInlineUploadBytes()), upload, {
      nativePicker: false,
    });

    expect(readCalls()).toBe(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      kind: 'attached',
      mention: { kind: 'file', id: 'uploads/正好.bin', label: '正好.bin' },
    });
  });
});

/**
 * 走路径那条：**内容一个字节都不进渲染层的内存**，因此也不受上面那个上限约束。
 *
 * **芯片上的名字取的是宿主落盘后那个，不是用户挑的那条路径的最后一段。** 两者会不一样
 * （同名加后缀、危险字符换 `_`），而合并另一条分支时那边的裁决胜出：三处（芯片、消息、
 * 盘上）必须是同一个名字，否则用户下次打开 `@` 会看到一个自己没起过的名字，而中间没有
 * 任何一处说过发生了什么。理由全文在 `attachments.ts` 的 `savedNameOf`。
 */
describe('把一条本机路径交给宿主', () => {
  it('不读内容，插的是宿主回的相对路径', async () => {
    const uploadPath = vi.fn(async () => ({ path: 'uploads/宿主起的名.pdf' }));

    const outcome = await uploadPathAsMention('/Users/me/文件/报告.pdf', uploadPath);

    expect(readCalls()).toBe(0);
    expect(uploadPath).toHaveBeenCalledWith('/Users/me/文件/报告.pdf');
    expect(outcome).toEqual({
      kind: 'attached',
      mention: { kind: 'file', id: 'uploads/宿主起的名.pdf', label: '宿主起的名.pdf' },
    });
  });

  it('宿主拒了就不插芯片——插了就是在说一份并不存在的文件', async () => {
    const outcome = await uploadPathAsMention('/Users/me/报告.pdf', async () => undefined);

    expect(outcome.kind).toBe('failed');
  });

  /**
   * **宿主那句话必须原样往上走，不能咽掉。**
   *
   * 这条路上有三种用户在正常操作里真会撞上的失败，宿主为每一种都写了一句带下一步
   * 的话：挑中的不是普通文件（macOS 上 `Safari.app` 在 POSIX 层就是个目录，而原生
   * 面板不加过滤器时照样让人选中它）、挑完到落盘之间文件被挪走、落点撞车。
   *
   * 咽掉的后果正是 `AttachRefusal` 头注释里判过死刑的那个形态：**没有芯片、没有
   * 提示、按钮闪一下**——用户会再点一次，然后再一次。与 `SkillInstaller` 同一条
   * 裁决：宿主的消息是专门写给用户看的，包一层通用话等于把唯一有用的部分删掉。
   *
   * 不断言那句话的内容（`topos/no-presentation-assertion`），断言的是**它原样到了**。
   */
  it('宿主抛出的那句话原样变成一次要摆给用户看的拒绝', async () => {
    const outcome = await uploadPathAsMention('/Users/me/Safari.app', () => {
      throw new RpcError(-32602, '宿主写给用户的那句话');
    });

    expect(outcome).toEqual({ kind: 'refused', message: '宿主写给用户的那句话' });
  });

  /** 抛的东西说不出一句人话时不硬编：那不是能摆给用户看的内容，退回静默失败。 */
  it('抛出的东西没有消息时退回 failed，不摆一句空话', async () => {
    const outcome = await uploadPathAsMention('/Users/me/报告.pdf', () => {
      throw new RpcError(-32000, '   ');
    });

    expect(outcome.kind).toBe('failed');
  });

  /**
   * 内容那条路同样会撞上宿主的话——`failUnnamable` 那句「该文件名无法在本机保存」
   * 是两条路共用的。**它此前也被咽掉了**，一并接上。
   */
  it('内容那条路上宿主的话同样摆出来', async () => {
    const outcome = await uploadAsMention(
      sized('坏名字', 10),
      () => {
        throw new RpcError(-32602, '宿主写给用户的那句话');
      },
      { nativePicker: false },
    );

    expect(outcome).toEqual({ kind: 'refused', message: '宿主写给用户的那句话' });
  });
});
