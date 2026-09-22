/** 附件上传的两条入口：浏览器 File 进入分块路径，本机路径由宿主直接复制。 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  uploadAsMention,
  uploadPathAsMention,
} from '@/features/conversation/application/composer/attachment-upload.js';
import { RpcError } from '@/platform/host/rpc-client.js';

function sized(name: string, size: number): File {
  const file = new File(['x'], name, { type: 'application/octet-stream' });
  // 真造一份几百 MB 只为量一个 size 太贵——判据本来就是 `size` 这一格。
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** 应用层只传递 File；分块读取由数据层负责。 */
let read: { readonly mock: { readonly calls: readonly unknown[] } };
const readCalls = (): number => read.mock.calls.length;

beforeEach(() => {
  read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
});

describe('大文件交给分块上传路径', () => {
  it('超过旧上限仍交出原文件，并用宿主真实落点生成引用', async () => {
    const file = sized('资料包.zip', 31 * 1024 * 1024);
    const upload = vi.fn(async () => ({ path: 'uploads/资料包.zip' }));

    const outcome = await uploadAsMention(file, upload);

    expect(readCalls()).toBe(0);
    expect(upload).toHaveBeenCalledWith(file);
    expect(outcome).toEqual({
      kind: 'attached',
      mention: { kind: 'file', id: 'uploads/资料包.zip', label: '资料包.zip' },
    });
  });
});

/**
 * 走路径那条：**内容一个字节都不进渲染层的内存**。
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
    const outcome = await uploadAsMention(sized('坏名字', 10), () => {
      throw new RpcError(-32602, '宿主写给用户的那句话');
    });

    expect(outcome).toEqual({ kind: 'refused', message: '宿主写给用户的那句话' });
  });
});
