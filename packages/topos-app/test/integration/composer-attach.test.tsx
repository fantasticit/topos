/**
 * 输入框里的**上传附件**。
 *
 * 用户给的文件必须落进工作区的 `uploads/`，并在消息里保留文件引用——模型据此拿到
 * 一条**精确的路径**，而不是"我刚上传了一张图"这种它无从下手的说法。
 *
 * 卡片对应的附件复用已有的 `file` mention 文法（`@file{路径|名字}`）：附件不是第四种东西，
 * 它就是一份工作区里的文件，只不过来路是用户。另造一类的代价是提交、hydrate、
 * 投影三处都要各认一遍。
 *
 * 判据是结构：按钮在不在、上传调用带了什么、输入框里有没有对应卡片。不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { uploadAsMention } from '@/features/conversation/application/composer/attachment-upload.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { readFileBase64 } from '@/shared/lib/read-file-base64.js';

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

/** 无需真造几十 MB：界面层只负责把浏览器 File 交给分块上传函数。 */
function huge(name: string): File {
  const file = pick(name, 'x');
  Object.defineProperty(file, 'size', { value: 31 * 1024 * 1024 });
  return file;
}

/** 让 effect 与微任务跑完。断言的是"这段时间里什么都没发生"。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
}

describe('输入框上传附件', () => {
  it('上传未完成时不能发送草稿，完成后连同附件一起发送', async () => {
    let complete: (value: { path: string }) => void = () => undefined;
    const pending = new Promise<{ path: string }>((resolve) => {
      complete = resolve;
    });
    const sent: string[] = [];
    const user = userEvent.setup();
    render(
      composer({
        onUpload: () => pending,
        onSend: (payload: { text: string }) => sent.push(payload.text),
      }),
    );
    await user.click(document.querySelector('[data-composer] [contenteditable]')!);
    await user.keyboard('分析附件');
    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('资料包.zip', '内容')] },
    });
    await waitFor(() => {
      expect(document.querySelector('[data-attachment-uploading]')).not.toBeNull();
    });
    fireEvent.submit(document.querySelector('form')!);
    expect(sent).toEqual([]);
    expect(document.querySelector('[data-composer-send]')?.hasAttribute('disabled')).toBe(true);

    complete({ path: 'uploads/资料包.zip' });
    await waitFor(() => {
      expect(document.querySelector('[data-attachment-card="uploads/资料包.zip"]')).not.toBeNull();
    });
    fireEvent.submit(document.querySelector('form')!);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('分析附件');
    expect(sent[0]).toContain('@file{uploads/资料包.zip|资料包.zip}');
  });

  it('召回旧消息并直接发送时，句中的附件引用保留原位', async () => {
    const sent = vi.fn();
    const original = '请比较 @file{uploads/a.pdf|a.pdf} 和 @file{notes.md}。';
    render(composer({ history: [original], onSend: sent }));
    const input = document.querySelector('[data-composer-input]')!;
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.submit(document.querySelector('form')!);
    expect(sent.mock.calls[0]?.[0].text).toBe(original);
  });

  it('发送只有附件的历史消息后退出浏览', async () => {
    const sent = vi.fn();
    const attachment = '@file{uploads/a.pdf|a.pdf}';
    render(composer({ history: [attachment], onSend: sent }));
    const input = document.querySelector('[data-composer-input]')!;
    const user = userEvent.setup();
    await user.type(input, '尚未发送的草稿');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    const form = input.closest('form')!;
    expect(form.querySelector('[data-attachment-card]')).not.toBeNull();
    fireEvent.submit(form);
    expect(sent.mock.calls[0]?.[0].text).toBe(attachment);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.textContent).toBe('');
    expect(form.querySelector('[data-attachment-card]')).toBeNull();
  });

  it('恢复只有附件的待填草稿后退出历史浏览', async () => {
    const history = ['@file{uploads/previous.pdf|previous.pdf}'];
    const { rerender } = render(composer({ history }));
    const input = document.querySelector('[data-composer-input]')!;
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    const form = input.closest('form')!;
    expect(form.querySelector('[data-attachment-card="uploads/previous.pdf"]')).not.toBeNull();

    const pendingPrompt = '@file{uploads/restored.pdf|restored.pdf}';
    rerender(composer({ history, pendingPrompt }));
    await waitFor(() =>
      expect(form.querySelector('[data-attachment-card="uploads/restored.pdf"]')).not.toBeNull(),
    );

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(form.querySelector('[data-attachment-card="uploads/restored.pdf"]')).not.toBeNull();
  });

  it('移除第一张卡片后，只发送剩余附件，不要求填写正文', async () => {
    const sent = vi.fn();
    render(
      composer({
        onUpload: async (file: File) => ({ path: `uploads/${file.name}` }),
        onSend: sent,
      }),
    );
    fireEvent.change(document.querySelector('[data-composer-attach-input]')!, {
      target: { files: [pick('first.txt', 'A'), pick('second.txt', 'B')] },
    });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-attachment-card]')).toHaveLength(2),
    );
    const first = document.querySelector('[data-attachment-card="uploads/first.txt"]')!;
    fireEvent.click(first.querySelector('[data-attachment-remove]')!);
    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-composer-input]'));
    });
    fireEvent.submit(document.querySelector('form')!);
    expect(sent.mock.calls[0]?.[0].text).toBe('@file{uploads/second.txt|second.txt}');
    expect(document.querySelector('[data-attachment-card]')).toBeNull();
  });

  it('上传期间显示文件状态，完成后状态退场并插入引用', async () => {
    let complete: (value: { path: string }) => void = () => undefined;
    const pending = new Promise<{ path: string }>((resolve) => {
      complete = resolve;
    });
    render(composer({ onUpload: () => pending }));

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [pick('资料包.zip', '内容')] },
    });

    await waitFor(() => {
      expect(document.querySelector('[data-attachment-uploading]')).not.toBeNull();
    });
    complete({ path: 'uploads/资料包.zip' });
    await waitFor(() => {
      expect(document.querySelector('[data-attachment-uploading]')).toBeNull();
      expect(document.querySelector('[data-attachment-card="uploads/资料包.zip"]')).not.toBeNull();
    });
  });

  it('宿主给了上传能力才摆按钮', () => {
    const { unmount } = render(composer({}));
    expect(document.querySelector('[data-composer-attach]')).toBeNull();
    unmount();

    render(composer({ onUpload: async () => ({ path: 'uploads/a.txt' }) }));
    expect(document.querySelector('[data-composer-attach]')).not.toBeNull();
  });

  it('选中文件后上传，并把返回的路径插成 chip', async () => {
    const asked: File[] = [];
    render(
      composer({
        onUpload: async (file: File) => {
          asked.push(file);
          return { path: `uploads/${file.name}` };
        },
      }),
    );

    const input = document.querySelector('[data-composer-attach-input]');
    fireEvent.change(input as Element, { target: { files: [pick('报告.txt', '正文')] } });

    await waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    expect(asked[0]?.name).toBe('报告.txt');
    expect(Buffer.from((await readFileBase64(asked[0]!)) ?? '', 'base64').toString('utf8')).toBe(
      '正文',
    );

    await waitFor(() => {
      expect(document.querySelector('[data-attachment-card="uploads/报告.txt"]')).not.toBeNull();
    });
  });

  it('一次选多份就逐个上传，每份一个 chip', async () => {
    const seen: string[] = [];
    render(
      composer({
        onUpload: async (file: File) => {
          seen.push(file.name);
          return { path: `uploads/${file.name}` };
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
      expect(document.querySelectorAll('[data-attachment-card]')).toHaveLength(2);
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
    expect(document.querySelector('[data-attachment-card], [data-mention-kind="file"]')).toBeNull();
  });
});

/**
 * **桌面端拿得到路径就别读内容。**
 *
 * 这条按钮此前一律走 `<input type="file">`：webview 里的 `File` 说不出自己在盘上
 * 的位置，于是附件只能「读进内存 → base64 → 单帧 JSON-RPC」。一份 200 MB 的文件
 * 在这条路上会让 webview 主线程同步序列化几百 MB 字符串——界面全无反应，随后
 * 进程被按内存杀掉。而扩展能力安装那条路早就改成了走原生对话框，附件这条一直没跟上。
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
      expect(
        document.querySelector('[data-attachment-card="uploads/宿主起的名.pdf"]'),
      ).not.toBeNull();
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
    expect(document.querySelector('[data-attachment-card], [data-mention-kind="file"]')).toBeNull();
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
    expect(document.querySelector('[data-attachment-card], [data-mention-kind="file"]')).toBeNull();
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
 * 网页文件框交出 File，后续由同一个分块上传函数处理。
 */
describe('网页回退仍交给分块上传', () => {
  it('超过旧上限的文件交给上传回调，并插入返回的引用', async () => {
    const upload = vi.fn(async (file: File) => ({ path: `uploads/${file.name}` }));
    render(composer({ onUpload: upload }));

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [huge('巨大.bin')] },
    });

    await waitFor(() => {
      expect(document.querySelector('[data-attachment-card="uploads/巨大.bin"]')).not.toBeNull();
    });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[0].size).toBe(31 * 1024 * 1024);
    expect(document.querySelector('[data-attach-refused]')).toBeNull();
  });

  it('一次选多份时，大文件与小文件均可上传', async () => {
    const seen: string[] = [];
    render(
      composer({
        onUpload: async (file: File) => {
          seen.push(file.name);
          return { path: `uploads/${file.name}` };
        },
      }),
    );

    fireEvent.change(document.querySelector('[data-composer-attach-input]') as Element, {
      target: { files: [huge('巨大.bin'), pick('小的.txt', '正文')] },
    });

    await waitFor(() => {
      expect(seen).toEqual(['巨大.bin', '小的.txt']);
    });
    expect(document.querySelectorAll('[data-attachment-card]')).toHaveLength(2);
  });
});

/**
 * **芯片上写的名字必须是盘上真有的那个。**
 *
 * 宿主会改名：同名不覆盖加后缀、危险字符换 `_`（含 `{}`，因为 mention 文法会把它们
 * 剥掉）。用原名当标签的话，用户在芯片、消息、盘上会看到三个不一样的名字，一个正确的
 * 都没有——而他下次打开 `@` 看到的是自己没起过的那个。
 *
 * `uploadAsMention` 回的是 `AttachOutcome` 信封，引用名取宿主真实落点。
 */
describe('芯片上的名字跟着落盘名走', () => {
  it('宿主改了名字时，芯片写的是改后那个，不是用户挑的那个', async () => {
    const outcome = await uploadAsMention(pick('设计稿{终版}.png', 'x'), async () => ({
      path: 'uploads/设计稿_终版_.png',
    }));

    expect(outcome).toEqual({
      kind: 'attached',
      mention: { kind: 'file', id: 'uploads/设计稿_终版_.png', label: '设计稿_终版_.png' },
    });
  });

  it('落在子目录里时只取最后一段当名字', async () => {
    const outcome = await uploadAsMention(pick('封面.png', 'x'), async () => ({
      path: 'uploads/照片/封面.png',
    }));

    expect(outcome.kind === 'attached' ? outcome.mention.label : undefined).toBe('封面.png');
  });
});

it('附件入口收拢到添加菜单，打开菜单后上传后显示可移除的卡片', async () => {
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
  fireEvent.click(document.querySelector('[data-plus-toggle]')!);
  const input = document.querySelector('[data-plus-menu] [data-composer-attach-input]');
  expect(input).not.toBeNull();
  fireEvent.change(input!, { target: { files: [pick('a.txt', '内容')] } });
  await waitFor(() => {
    const card = document.querySelector('[data-attachment-card="uploads/a.txt"]');
    expect(card?.querySelector('[data-attachment-remove]')).toBeTruthy();
  });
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
  fireEvent.click(document.querySelector('[data-plus-toggle]')!);
  fireEvent.change(document.querySelector('[data-composer-attach-input]')!, {
    target: { files: [pick('first.txt', 'one'), pick('second.txt', 'two')] },
  });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  fireEvent.click(document.querySelector('[data-plus-toggle]')!);
  expect((document.querySelector('[data-composer-attach]') as HTMLButtonElement).disabled).toBe(
    true,
  );
  finish({ path: 'uploads/second.txt' });
  await waitFor(() =>
    expect(document.querySelector('[data-attachment-card="uploads/second.txt"]')).not.toBeNull(),
  );
});

it('上传取消入口停止该文件并解除输入框发送限制', async () => {
  const upload = vi.fn(
    (_file: File, feedback?: { signal: AbortSignal; onProgress: (bytes: number) => void }) =>
      new Promise<undefined>((resolve) => {
        feedback?.onProgress(1);
        feedback?.signal.addEventListener('abort', () => resolve(undefined), { once: true });
      }),
  );
  render(composer({ onUpload: upload }));
  fireEvent.change(document.querySelector('[data-composer-attach-input]')!, {
    target: { files: [pick('中止.txt', '内容')] },
  });
  await waitFor(() => expect(document.querySelector('[data-attachment-uploading]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-attachment-uploading] button')!);
  await waitFor(() => {
    expect(upload.mock.calls[0]?.[1]?.signal.aborted).toBe(true);
    expect(document.querySelector('[data-composer-attach]')?.getAttribute('aria-busy')).toBe(
      'false',
    );
    expect(document.querySelector('[data-attachment-card]')).toBeNull();
  });
});

it('恢复失败指令时只填入输入框，保留已有草稿且不会自动发送', async () => {
  const send = vi.fn();
  const user = userEvent.setup();
  const view = render(composer({ retryPrompt: '重新整理材料', onSend: send }));
  const editor = document.querySelector('[data-composer-input]')!;
  const restore = view.getByRole('button', { name: '恢复上次指令' });
  await user.click(restore);
  expect(editor.textContent).toContain('重新整理材料');
  expect(document.activeElement).toBe(editor);
  expect(send).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: '恢复上次指令' })).toBeNull();
});
