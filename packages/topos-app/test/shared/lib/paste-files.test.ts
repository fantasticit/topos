/**
 * **从一次粘贴 / 拖放里挑文件。**
 *
 * 三条判断各对应一种真会发生的坏法（论证在 `paste-files.ts` 头部）：
 * 富文本粘贴变成上传截图、系统截图落成一堆同名文件、拖目录进来传了个空文件。
 */
import { describe, expect, it } from 'vitest';

import { filesFromClipboard, filesFromDrop, type ClipboardLike } from '@/shared/lib/paste-files.js';

const NOW = 1_760_000_000_000;

function file(name: string, type: string, bytes = 8): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function clipboard(files: File[], text = ''): ClipboardLike {
  return { files, getData: () => text };
}

describe('粘贴', () => {
  it('剪贴板里是文件就挑出来', () => {
    const png = file('shot.png', 'image/png');

    expect(filesFromClipboard(clipboard([png]), NOW)).toEqual([png]);
  });

  it('一次粘多份全都要', () => {
    const files = [file('a.png', 'image/png'), file('b.pdf', 'application/pdf')];

    expect(filesFromClipboard(clipboard(files), NOW)).toHaveLength(2);
  });

  /**
   * 从 Word / 办公套件 / 网页复制的富文本，剪贴板里**同时**有 `text/plain` 和一张渲染快照。
   * 只看 `files.length` 的话，用户粘一段字会平白上传一张图，而那段字反而没进去。
   */
  it('同时带着文本时当普通粘贴处理，不上传', () => {
    const withText = clipboard([file('snapshot.png', 'image/png')], '从别处复制的一段话');

    expect(filesFromClipboard(withText, NOW)).toEqual([]);
  });

  it('纯文本粘贴当然不上传', () => {
    expect(filesFromClipboard(clipboard([], '只有文字'), NOW)).toEqual([]);
  });

  it('什么都没有时返回空', () => {
    expect(filesFromClipboard({}, NOW)).toEqual([]);
  });
});

describe('无名文件要补名字', () => {
  it('系统截图（名字为空）补一个带时刻、带扩展名的名字', () => {
    const shot = file('', 'image/png');

    const [picked] = filesFromClipboard(clipboard([shot]), NOW);

    expect(picked?.name).toBe(`pasted-${String(NOW)}.png`);
    expect(picked?.type).toBe('image/png');
  });

  it('一次粘多张无名图各有各的名字——同一毫秒里不许重名', () => {
    const shots = [file('', 'image/png'), file('', 'image/png')];

    const names = filesFromClipboard(clipboard(shots), NOW).map((one) => one.name);

    expect(new Set(names).size).toBe(2);
  });

  it('本来就有名字的原样留着——Chrome 给截图的名字是 image.png', () => {
    const named = file('image.png', 'image/png');

    expect(filesFromClipboard(clipboard([named]), NOW)[0]?.name).toBe('image.png');
  });

  /**
   * **判据是"有没有扩展名"，不是"名字空不空"。**
   *
   * 这条是变异检验补出来的：把判断放宽成 `name !== ''` 时，上面那些用例一条都没红——
   * 因为它们给的无名文件名字都是空串。而这个形态真会发生：一些浏览器给剪贴板截图的
   * 名字是不带扩展名的 `image`，落进 `uploads/` 之后系统与图片库都认不出它是什么。
   */
  it('名字非空但没有扩展名，照样要补', () => {
    const shot = file('image', 'image/png');

    expect(filesFromClipboard(clipboard([shot]), NOW)[0]?.name).toBe(`pasted-${String(NOW)}.png`);
  });

  it('认不出类型时不硬编一个扩展名', () => {
    const unknown = file('', 'application/x-whatever');

    expect(filesFromClipboard(clipboard([unknown]), NOW)[0]?.name).toBe(`pasted-${String(NOW)}`);
  });

  /**
   * 补名字是**重造一个 `File`**，所以必须确认内容没被动过——传上去的字节要是变了，
   * 现象是"图能上传但打不开"，而路径与名字都好好的。
   *
   * 走 `FileReader` 而不是 `file.arrayBuffer()`：jsdom 的 `File` 上没有那个方法
   * （产线代码里 `readFileBase64` 走的也是 `FileReader`，这里与它同源）。
   */
  it('字节原样带过去，补名字不该动内容', async () => {
    const shot = new File([new Uint8Array([1, 2, 3, 4])], '', { type: 'image/png' });

    const [picked] = filesFromClipboard(clipboard([shot]), NOW);

    expect(await bytesOf(picked as File)).toEqual([1, 2, 3, 4]);
  });
});

describe('空字节一律不接', () => {
  /** 拖一个目录进来时它也在 `files` 里：`size` 为 0、`type` 为空。 */
  it('目录（0 字节）不上传', () => {
    expect(filesFromClipboard(clipboard([file('某个目录', '', 0)]), NOW)).toEqual([]);
  });

  it('混着来时只挑得动的那些', () => {
    const mixed = [file('dir', '', 0), file('a.png', 'image/png')];

    expect(filesFromClipboard(clipboard(mixed), NOW).map((one) => one.name)).toEqual(['a.png']);
  });
});

describe('拖放', () => {
  it('拖文件进来照样挑得出', () => {
    const dropped = file('report.pdf', 'application/pdf');

    expect(filesFromDrop(clipboard([dropped]), NOW)).toEqual([dropped]);
  });

  /**
   * 拖放**不看文本**：浏览器在拖文件时会顺带给一个 `text/plain`（就是文件名），
   * 按粘贴那条规则判的话，每一次拖文件都会被当成拖文字而放过。
   */
  it('浏览器顺带给的文件名文本不该让它放过', () => {
    const data = clipboard([file('report.pdf', 'application/pdf')], 'report.pdf');

    expect(filesFromDrop(data, NOW)).toHaveLength(1);
  });

  it('拖一段选中的文字进来时没有文件，返回空', () => {
    expect(filesFromDrop(clipboard([], '一段文字'), NOW)).toEqual([]);
  });
});

/** 读出一份 `File` 的字节。jsdom 的 `File` 没有 `arrayBuffer`，走 `FileReader`。 */
async function bytesOf(file: File): Promise<number[]> {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('读不出来'));
    reader.readAsArrayBuffer(file);
  });
  return [...new Uint8Array(buffer)];
}
