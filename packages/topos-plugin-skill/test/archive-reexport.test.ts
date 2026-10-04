/**
 * 本插件的安装入口与解压入口必须转出同一个名字判定，避免两条入口漂移。
 */
import { describe, expect, it } from 'vitest';

import { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@/archive-name';
import {
  ARCHIVE_SUFFIXES as ENTRY_SUFFIXES,
  archiveBaseName as entryBaseName,
  isArchiveFile as entryIsArchive,
} from '@/install-tool';

describe('压缩包名字表的转发', () => {
  it('安装入口转出的就是插件所有者那三个符号本身', () => {
    expect(entryIsArchive).toBe(isArchiveFile);
    expect(entryBaseName).toBe(archiveBaseName);
    expect(ENTRY_SUFFIXES).toBe(ARCHIVE_SUFFIXES);
  });

  it('识别并剥掉所有受支持后缀', () => {
    expect([...ARCHIVE_SUFFIXES]).toEqual(['.zip', '.tar.gz', '.tgz', '.tar']);
    expect(isArchiveFile('Charts.Tar.Gz')).toBe(true);
    expect(archiveBaseName('C:\\Users\\me\\Charts.Tar.Gz')).toBe('Charts');
  });
});
