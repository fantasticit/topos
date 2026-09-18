/**
 * 输入框里的**上传附件**。
 *
 * 用户给的文件必须落进工作区的 `uploads/`，并在消息里变成一个 chip——模型据此拿到
 * 一条**精确的路径**，而不是"我刚上传了一张图"这种它无从下手的说法。
 *
 * chip 复用已有的 `file` mention 文法（`@file{路径|名字}`）：附件不是第四种东西，
 * 它就是一份工作区里的文件，只不过来路是用户。另造一类的代价是提交、hydrate、
 * 投影三处都要各认一遍。
 *
 * 判据是结构：按钮在不在、上传调用带了什么、编辑器里有没有那个 chip。不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { maxInlineUploadBytes } from '@topos/core/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { uploadAsMention } from '@/features/conversation/application/composer/attachment-upload.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.__TOPOS_PICK_UPLOAD;
});

function composer(props: Record<string, unknown>) {
  return (
    <AppComposer
      workspaceId="w1"
      sandboxMode={initialState().sandboxMode}
      dispatch={() => undefined}
      placement="transcript"
      {...props}
    />
  );
}

function pick(name: string, text: string): File {
  return new File([text], name, { type: 'text/plain' });
}

/** 一份塞不进控制面的文件。真造几十 MB 太贵——判据本来就是 `size` 这一格。 */
function huge(name: string): File {
  const file = pick(name, 'x');
  Object.defineProperty(file, 'size', { value: maxInlineUploadBytes() + 1 });
  return file;
}

/** 让 effect 与微任务跑完。断言的是"这段时间里什么都没发生"。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
}

describe('输入框上传附件', () => {
  it('宿主给了上传能力才摆按钮', () => {
    const { unmount } = render(composer({}));
    expect(document.querySelector('[data-composer-attach]')).toBeNull();
    unmount();

    render(composer({ onUpload: async () => ({ path: 'uploads/a.txt' }) }));
    expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
  });

  it('选中文件后上传，并把返回的路径插成 chip', async () => {
    const asked: Array<{ name: string; bytes: string }> = [];
    render(
      composer({
        onUpload: async (name: string, bytes: string) => {
          asked.push({ name, bytes });
          return { path: `uploads/${name}` };
        },
      }),
    );

    const input = document.querySelector('[data-composer-attach-input]');
    fireEvent.change(input as Element, { target: { files: [pick('报告.txt', '正文')] } });

    await waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    expect(asked[0]?.name).toBe('报告.txt');
    // 内容按 base64 交给宿主：控制面是 JSON，塞不下裸字节。
    expect(Buffer.from(asked[0]?.bytes ?? '', 'base64').toString('utf8')).toBe('正文');

    await waitFor(() => {
      expect(
        document.querySelector('[data-mention-kind="file"][data-mention-id="uploads/报告.txt"]'),
      ).not.toBeNull();
    });
  });

  it('一次选多份就逐个上传，每份一个 chip', async () => {
    const seen: string[] = [];
    render(
      composer({
        onUpload: async (name: string) => {
          seen.push(name);
          return { path: `uploads/${name}` };
        },
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('甲.txt', '1'), pick('乙.txt', '2')] },
    });

    await waitFor(() => {
      expect(seen).toEqual(['甲.txt', '乙.txt']);
    });
    await waitFor(() => {
      expect(document.querySelectorAll('[data-mention-kind="file"]')).toHaveLength(2);
    });
  });

  it('上传失败不插 chip——插了就是在说一份并不存在的文件', async () => {
    render(
      composer({
        onUpload: async () => undefined,
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('丢了.txt', 'x')] },
    });

    await waitFor(() => {
      expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
    });
    expect(document.querySelector('[data-mention-kind="file"]')).toBeNull();
  });
});

/**
 * **桌面端拿得到路径就别读内容。**
 *
 * 这条按钮此前一律走 `<input type="file">`：webview 里的 `File` 说不出自己在盘上
 * 的位置，于是附件只能「读进内存 → base64 → 单帧 JSON-RPC」。一份 200 MB 的文件
 * 在这条路上会让 webview 主线程同步序列化几百 MB 字符串——界面全无反应，随后
 * 进程被按内存杀掉。而技能安装那条路早就改成了走原生对话框，附件这条一直没跟上。
 *
 * 三档降级各一条用例，缺任何一条那一支就只在类型上成立。
 */
describe('桌面端走原生对话框拿路径', () => {
  it('挑中了就把路径交给宿主，一个字节都不读', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
    const sources: string[] = [];
    window.__TOPOS_PICK_UPLOAD = async () => ['/Users/me/资料/报告.pdf'];
    render(
      composer({
        onUpload: async () => ({ path: 'uploads/绝不该走这条.txt' }),
        onUploadPath: async (source: string) => {
          sources.push(source);
          return { path: 'uploads/宿主起的名.pdf' };
        },
      }),
    );

    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await waitFor(() => {
      expect(sources).toEqual(['/Users/me/资料/报告.pdf']);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-mention-id="uploads/宿主起的名.pdf"]')).not.toBeNull();
    });
    // base64 那条路一步都没走：卡死正是在 `readAsDataURL` 之后发生的。
    expect(read).not.toHaveBeenCalled();
  });

  it('一次挑多份，每份各交一次', async () => {
    const sources: string[] = [];
    window.__TOPOS_PICK_UPLOAD = async () => ['/tmp/甲.png', '/tmp/乙.pdf'];
    render(
      composer({
        onUpload: async () => undefined,
        onUploadPath: async (source: string) => {
          sources.push(source);
          return { path: `uploads/${source.slice(5)}` };
        },
      }),
    );

    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await waitFor(() => {
      expect(sources).toEqual(['/tmp/甲.png', '/tmp/乙.pdf']);
    });
  });

  /**
   * **宿主拒了要说出来。**
   *
   * 最日常那一种：macOS 上点回形针挑了 `Safari.app`——原生面板不加过滤器时照样
   * 让人选中它，而它在 POSIX 层是个目录，宿主当场拒绝并回一句带下一步的话。
   * 咽掉的话用户看到的是「选了文件、没有芯片、没有报错」，然后他会再点一次。
   */
  it('宿主拒绝时把它那句话摆出来，而不是静默什么都不发生', async () => {
    window.__TOPOS_PICK_UPLOAD = async () => ['/Applications/Safari.app'];
    render(
      composer({
        onUpload: async () => undefined,
        onUploadPath: () => {
          throw new Error('宿主写给用户的那句话');
        },
      }),
    );

    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-attach-refused]')).not.toBeNull();
    });
    expect(document.querySelector('[data-mention-kind="file"]')).toBeNull();
  });

  /** 取消**什么都不做**：退回去再弹一个网页版文件框会让人莫名其妙。 */
  it('用户取消时既不上传也不退回网页文件框', async () => {
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click');
    const uploadPath = vi.fn();
    window.__TOPOS_PICK_UPLOAD = async () => [];
    render(composer({ onUpload: async () => undefined, onUploadPath: uploadPath }));

    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await settle();
    expect(uploadPath).not.toHaveBeenCalled();
    expect(clicked).not.toHaveBeenCalled();
    expect(document.querySelector('[data-mention-kind="file"]')).toBeNull();
  });

  /** 浏览器里跑的开发服，或旧外壳配新页面：退回 `<input type="file">`，仍然传得上。 */
  it('没有原生对话框时退回网页文件框', async () => {
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click');
    render(
      composer({ onUpload: async () => undefined, onUploadPath: async () => ({ path: 'x' }) }),
    );

    fireEvent.click(document.querySelector('[data-composer-attach]') as Element);

    await waitFor(() => {
      expect(clicked).toHaveBeenCalled();
    });
  });
});

/**
 * **网页回退那条有天花板，撞上去的代价是整个界面掉线甚至崩掉。**
 *
 * 判据是**根本没读**，不是"发了被拒"：`readAsDataURL` 一旦调用，那几百 MB 就已经
 * 进过一次内存了。与 `skill-install-pane.test.tsx` 里技能包那条同一条裁决。
 */
describe('网页回退那条的上传上限', () => {
  it('超限的文件不读也不发，并且把话说出来', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
    const upload = vi.fn();
    render(composer({ onUpload: upload }));

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [huge('巨大.bin')] },
    });

    await waitFor(() => {
      expect(document.querySelector('[data-attach-refused]')).not.toBeNull();
    });
    expect(read).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('一次选多份时，超限那份被拦下不影响其余的', async () => {
    const seen: string[] = [];
    render(
      composer({
        onUpload: async (name: string) => {
          seen.push(name);
          return { path: `uploads/${name}` };
        },
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [huge('巨大.bin'), pick('小的.txt', '正文')] },
    });

    await waitFor(() => {
      expect(seen).toEqual(['小的.txt']);
    });
    expect(document.querySelector('[data-attach-refused]')).not.toBeNull();
  });
});

/**
 * **芯片上写的名字必须是盘上真有的那个。**
 *
 * 宿主会改名：同名不覆盖加后缀、危险字符换 `_`（含 `{}`，因为 mention 文法会把它们
 * 剥掉）。用原名当标签的话，用户在芯片、消息、盘上会看到三个不一样的名字，一个正确的
 * 都没有——而他下次打开 `@` 看到的是自己没起过的那个。
 *
 * 合并两条分支时这两条跟着 `uploadAsMention` 的签名一起换了形：它现在收第三个入参
 * （回退路径要按 `nativePicker` 决定超限时说哪句话），回的是 `AttachOutcome` 信封而
 * 不是裸 mention。**断言的事实一个字没改**——改的只是从哪儿把它取出来。
 */
describe('芯片上的名字跟着落盘名走', () => {
  it('宿主改了名字时，芯片写的是改后那个，不是用户挑的那个', async () => {
    const outcome = await uploadAsMention(
      pick('设计稿{终版}.png', 'x'),
      async () => ({ path: 'uploads/设计稿_终版_.png' }),
      { nativePicker: false },
    );

    expect(outcome).toEqual({
      kind: 'attached',
      mention: { kind: 'file', id: 'uploads/设计稿_终版_.png', label: '设计稿_终版_.png' },
    });
  });

  it('落在子目录里时只取最后一段当名字', async () => {
    const outcome = await uploadAsMention(
      pick('封面.png', 'x'),
      async () => ({ path: 'uploads/照片/封面.png' }),
      { nativePicker: false },
    );

    expect(outcome.kind === 'attached' ? outcome.mention.label : undefined).toBe('封面.png');
  });
});

it('附件入口收拢到添加菜单，打开菜单后仍可选择文件', () => {
  render(composer({ onUpload: async () => ({ path: 'uploads/a.txt' }) }));
  /*
   * **菜单关着时，菜单里那一份整个不在文档里。**
   *
   * 这里原先断的是「第一个 `[data-composer-attach]` 有个带 `hidden` 的祖先」——那是
   * 当时的实现形态：整张飞出面板一直渲染着、靠 `hidden` 藏起来，所以文档里第一个
   * 附件入口是菜单里那一份。浮层改走 `DocumentOverlay` 之后关着时**不渲染**，
   * 于是文档里第一个变成了工具条上那一份，而它本来就不该是藏着的。
   *
   * 断言跟着挪到直接说这件事的那一层，而且更严：不是「藏着」，是「不存在」。
   */
  expect(document.querySelector('[data-plus-menu] [data-composer-attach]')).toBeNull();
  fireEvent.click(document.querySelector('[data-skill-toggle]')!);
  expect(document.querySelector('[data-plus-menu] [data-composer-attach]')).not.toBeNull();
});

it('连续上传未结束时关闭再打开菜单，仍保持上传中状态', async () => {
  let finish: (value: { path: string }) => void = () => undefined;
  const pending = new Promise<{ path: string }>((resolve) => {
    finish = resolve;
  });
  const upload = vi
    .fn()
    .mockResolvedValueOnce({ path: 'uploads/first.txt' })
    .mockReturnValueOnce(pending);
  render(composer({ onUpload: upload }));
  fireEvent.click(document.querySelector('[data-skill-toggle]')!);
  fireEvent.change(document.querySelector('[data-composer-attach-input]')!, {
    target: { files: [pick('first.txt', 'one'), pick('second.txt', 'two')] },
  });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  fireEvent.click(document.querySelector('[data-skill-toggle]')!);
  expect((document.querySelector('[data-composer-attach]') as HTMLButtonElement).disabled).toBe(
    true,
  );
  finish({ path: 'uploads/second.txt' });
  await waitFor(() =>
    expect(document.querySelector('[data-mention-id="uploads/second.txt"]')).not.toBeNull(),
  );
});
