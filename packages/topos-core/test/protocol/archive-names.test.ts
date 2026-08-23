/**
 * **压缩包的后缀表只许有一份，而界面引得到的只有 `@topos/core/protocol`。**
 *
 * 界面上「上传一个压缩包装成技能」这条路要在把几十 MB base64 发出去**之前**说清
 * 「这个后缀我不认」，还要预览「它会装成什么名字」。这两件事的判据必须与真正解压
 * 的那一侧**逐字一致**——否则界面预览 `charts`、盘上装出来叫别的，或者界面放行了
 * 一个解压侧当场拒绝的后缀，用户等完一次上传才看到失败。
 *
 * 而 `node/skill-archive.ts` 引 `node:zlib`：把它塞进 webview 的打包，
 * rollup 当场报 `"inflateRawSync" is not exported by "__vite-browser-external"`
 * （实测过）。所以这两个**纯字符串**判定住在协议层，解压那侧转出同一份。
 */
import { describe, expect, it } from 'vitest';

import { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@/protocol/archive-names';

describe('压缩包后缀的判别', () => {
  it('认 zip / tar.gz / tgz / tar，其余一律不是', () => {
    expect(isArchiveFile('a.zip')).toBe(true);
    expect(isArchiveFile('a.tar.gz')).toBe(true);
    expect(isArchiveFile('a.tgz')).toBe(true);
    expect(isArchiveFile('a.tar')).toBe(true);
    expect(isArchiveFile('SKILL.md')).toBe(false);
    expect(isArchiveFile('a.rar')).toBe(false);
    expect(isArchiveFile('zip')).toBe(false);
  });

  it('大小写不该决定认不认——用户从 Windows 拖来的常是 .ZIP', () => {
    expect(isArchiveFile('Charts.ZIP')).toBe(true);
    expect(isArchiveFile('Charts.Tar.Gz')).toBe(true);
  });

  it('后缀表是可枚举的，界面要靠它把「支持哪几种」说出来', () => {
    expect([...ARCHIVE_SUFFIXES]).toEqual(['.zip', '.tar.gz', '.tgz', '.tar']);
  });
});

describe('缺省技能名', () => {
  it('去掉压缩包后缀，`.tar.gz` 要整段去掉而不是只去 `.gz`', () => {
    expect(archiveBaseName('charts.tar.gz')).toBe('charts');
    expect(archiveBaseName('charts.tgz')).toBe('charts');
    expect(archiveBaseName('charts.zip')).toBe('charts');
    expect(archiveBaseName('charts.tar')).toBe('charts');
  });

  it('只留最后一段：目录部分不该跑进技能名里', () => {
    expect(archiveBaseName('/tmp/下载/charts.zip')).toBe('charts');
    // 浏览器里 `File.name` 已经是基名，但 Windows 上的路径仍会以反斜杠形态传进来。
    expect(archiveBaseName('C:\\Users\\me\\charts.zip')).toBe('charts');
  });

  it('不是压缩包就原样给回去——调用方自己判该不该用它', () => {
    expect(archiveBaseName('SKILL.md')).toBe('SKILL.md');
  });

  it('大小写不同的后缀也要去掉，且保留原名的大小写', () => {
    expect(archiveBaseName('Charts.ZIP')).toBe('Charts');
  });
});

/*
 * **「解压那一侧转出的是同一个引用」那一条搬走了。**
 *
 * 判据一字未改（落在"是同一个函数"，不落在"两边行为一致"——后者用几条样例就能同时
 * 通过两份互相漂移的实现）。搬的原因是解压那一侧随技能去了 `@topos/plugin-skill`，
 * 而 core 不许依赖插件。用例现在住在那个包的 `archive-reexport.test.ts`。
 */
