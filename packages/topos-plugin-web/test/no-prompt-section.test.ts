/**
 * **本包只注册工具，一个字都不往系统提示词里塞**（design §3.1，与图像两包同一判据）。
 *
 * 系统提示词每一轮都发，工具描述与结果前缀也是；要对模型说的话（外部内容只当资料、要全文
 * 用 web_fetch、引用时写成链接）逐字在工具描述与结果里，再写一节提示词就是同一句话付两遍钱。
 *
 * 守两个失败形态：
 *  1. 那一节长出来——提示词目录、清单里的 prompts 声明、公开面上的提示词接线点，任一出现即红；
 *  2. 知识没落到别处——最后一条把「要全文用 web_fetch」钉在 web_search 自己的描述里。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import * as publicSurface from '@/index';
import { createSearchTool } from '@/search-tool';

const packageRoot = path.resolve(import.meta.dirname, '..');

describe('网页访问只走工具面', () => {
  it('包里没有提示词目录，清单不声明提示词节，发布物不带它', async () => {
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8')) as {
      files: string[];
      toposPlugin: { declares: { prompts: unknown[] } };
    };

    expect(await readdir(packageRoot)).not.toContain('prompts');
    expect(manifest.files).toEqual(['dist']);
    expect(manifest.toposPlugin.declares.prompts).toEqual([]);
  });

  it('公开面上没有任何提示词接线点', () => {
    expect(Object.keys(publicSurface).filter((name) => /prompt/iu.test(name))).toEqual([]);
  });

  it('web_search 的描述里指向 web_fetch——「要全文怎么办」在工具面上有答案', () => {
    const tool = createSearchTool({
      provider: { id: 'fixture', search: async () => ({ sources: [], truncated: false }) },
      target: { kind: 'network', protocol: 'https', host: 'search.test', port: 443 },
      signal: () => new AbortController().signal,
    });

    expect(tool.description).toContain('web_fetch');
  });
});
