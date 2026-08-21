/**
 * **压缩包的后缀表只有一份，转出的是同一个引用。**
 *
 * 这一条从 core 的 `test/protocol/archive-names.test.ts` 搬来，判据一字未改：落在
 * **「是同一个函数」**，不落在「两边行为一致」——后者用几条样例就能同时通过两份
 * 互相漂移的实现，而漂移的现象正是"界面说这个后缀我不认，后台却装得进去"。
 *
 * 名字表本身留在 `@topos/core/protocol`（webview 引的就是它，那边连 `node:*` 都禁），
 * 解压那一侧随技能来了本包。于是本包必须**转发**而不是**另写一份**。
 */
import { describe, expect, it } from 'vitest';

import {
  ARCHIVE_SUFFIXES as PROTOCOL_SUFFIXES,
  archiveBaseName as protocolBaseName,
  isArchiveFile as protocolIsArchive,
} from '@topos/core/protocol';

import { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@/archive';
import {
  ARCHIVE_SUFFIXES as ENTRY_SUFFIXES,
  archiveBaseName as entryBaseName,
  isArchiveFile as entryIsArchive,
} from '@/install-tool';

describe('压缩包名字表的转发', () => {
  it('解压那一侧转出的就是协议层那三个符号本身', () => {
    expect(isArchiveFile).toBe(protocolIsArchive);
    expect(archiveBaseName).toBe(protocolBaseName);
    expect(ARCHIVE_SUFFIXES).toBe(PROTOCOL_SUFFIXES);
  });

  /**
   * **界面走的是安装那个入口**，不是 `archive.ts`。多一层转发就多一处能漂移的地方，
   * 因此这一层也要断——它此前没人守，而它正是界面拿到的那一份。
   */
  it('安装入口再转一层，转出的仍然是同一批，不是抄的', () => {
    expect(entryIsArchive).toBe(protocolIsArchive);
    expect(entryBaseName).toBe(protocolBaseName);
    expect(ENTRY_SUFFIXES).toBe(PROTOCOL_SUFFIXES);
  });
});
