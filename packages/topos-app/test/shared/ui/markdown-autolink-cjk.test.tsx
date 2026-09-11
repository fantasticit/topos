/**
 * **自动链接不许把后面的中文正文吃进地址。**
 *
 * 用户实测截图：模型写了
 *
 * ```text
 * 编辑器已启动：**http://127.0.0.1:56417/?doc=ai-ppt-direction-deck**——这是本次 PPT 的在线编辑地址。
 * ```
 *
 * 屏幕上从 `http` 一直到「这是本次」整段是蓝的、带下划线，而**点下去打不开**——
 * `remark-gfm@4` 解析出来的 `href` 是
 * `http://127.0.0.1:56417/?doc=ai-ppt-direction-deck**——这是本次`（实测原文，不是推测）。
 *
 * GFM 的自动链接只在**空白**处收手，尾部也只剥那一小撮 ASCII 标点；它对全角标点与汉字
 * 一无所知，而中文正文里"地址后面紧跟一句话、中间没有空格"是常态。
 *
 * 判据落在 `href` 与链接文字上——**那是这条缺陷的实体**（地址错了、点不开），
 * 不是文案也不是颜色。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

const URL = 'http://127.0.0.1:56417/?doc=ai-ppt-direction-deck';
/** 现场原文：地址被一对星号裹着，右边紧跟全角破折号与中文。 */
const SCENE = `编辑器已启动：**${URL}**——这是本次 PPT 的在线编辑地址。`;

async function draw(text: string) {
  const view = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => {
    expect(view.container.querySelector('.markdown-flow')?.childElementCount ?? 0).toBeGreaterThan(
      0,
    );
  });
  return view;
}

describe('自动链接的边界', () => {
  it('地址到中文为止，点得开的就是那个地址', async () => {
    const view = await draw(SCENE);
    const link = view.container.querySelector('a');

    expect(link?.getAttribute('href')).toBe(URL);
  });

  it('链接文字里没有中文，也没有漏出来的星号', async () => {
    const view = await draw(SCENE);
    const text = view.container.querySelector('a')?.textContent ?? '';

    expect(text).toBe(URL);
    expect(text).not.toContain('*');
  });

  /** **切下来的尾巴一个字都不许丢**：它是正文，只是不再属于链接。 */
  it('被切下来的中文仍然在屏幕上', async () => {
    const view = await draw(SCENE);
    const body = view.container.textContent ?? '';

    expect(body).toContain('这是本次 PPT 的在线编辑地址。');
  });

  /**
   * **对照组一：写成 `[标题](地址)` 的那些一个字都不动。**
   * 它们的文字与地址本来就不同，这条变换连碰都不该碰——包括地址里真的有中文的那种。
   */
  it('显式链接不受影响，哪怕地址里有中文', async () => {
    const view = await draw('见 [说明文档](http://example.internal/文档/入门)。');
    const link = view.container.querySelector('a');

    /*
     * **比的是解码之后的地址**：渲染那一层会把非 ASCII 百分号编码（`/文档/` →
     * `/%E6%96%87%E6%A1%A3/`），那是它一直以来的行为，与这条变换无关。
     * 这里要钉的是"一个字符都没被截掉"，不是"字节长什么样"。
     */
    expect(decodeURI(link?.getAttribute('href') ?? '')).toBe('http://example.internal/文档/入门');
    expect(link?.textContent).toBe('说明文档');
  });

  /**
   * **没有星号、中文直接粘在地址后面**——这一档单靠"剥掉星号"是拦不住的。
   *
   * 变异检验实测：只留 `*` 那一段截断规则时，上面几条用例照样全绿（那个场景在第一个
   * 星号处就停住了）。这一条才是中文那几段码位的存在理由。
   */
  it('中文直接粘在地址后面时也截得住', async () => {
    const view = await draw(`部署在 ${URL}——这是地址。`);
    const link = view.container.querySelector('a');

    expect(link?.getAttribute('href')).toBe(URL);
    expect(view.container.textContent ?? '').toContain('——这是地址。');
  });

  /**
   * **对照组三：地址里合法且常见的那几个符号不许被当成边界。**
   *
   * `~` 与 `_` 在 RFC 3986 里是 unreserved 字符（`~user`、`a_b` 到处都是）。
   * 第一版把它们当作 markdown 强调符一起截掉了——那是拿一个缺陷换另一个。
   */
  it('地址里的 ~ 与 _ 原样保留', async () => {
    const deep = 'http://example.internal/~user/a_b-c.d?q=1&r=2#top';
    const view = await draw(`见 ${deep} 。`);

    expect(view.container.querySelector('a')?.getAttribute('href')).toBe(deep);
  });

  /** **对照组二：干净的自动链接原样保留**，不许被截短一个字符。 */
  it('后面没有粘着正文的自动链接原样保留', async () => {
    const view = await draw(`部署在 ${URL} 上。`);
    const link = view.container.querySelector('a');

    expect(link?.getAttribute('href')).toBe(URL);
    expect(link?.textContent).toBe(URL);
  });
});
