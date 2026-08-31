import { describe, expect, it } from 'vitest';
import { artifactGetCommand, excerptLines, formatBytes, supersededText } from '@/cli/render.js';
describe('取回命令', () => {
  it('带上这一件产物的标识，缺省取回到当前目录', () => {
    expect(artifactGetCommand('a3f9c1')).toBe('topos artifact get a3f9c1 -o .');
  });

  it('可以指定落点——同一条命令的两个用法不分成两种写法', () => {
    expect(artifactGetCommand('a3f9c1', 'dist')).toBe('topos artifact get a3f9c1 -o dist');
  });
});

describe('大小的可读形态', () => {
  it('小于一千字节时按字节原样给出，不四舍五入成 0.0 KB', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(937)).toBe('937 B');
  });

  it('大到一定量级换单位，保留一位小数——两位在终端里只是噪声', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2_517_000)).toBe('2.4 MB');
  });

  it('负数与非有限数不装作知道：**不显示一个编出来的大小**', () => {
    expect(formatBytes(-1)).toBe('大小未知');
    expect(formatBytes(Number.NaN)).toBe('大小未知');
  });
});

describe('取代关系的措辞', () => {
  it('说得出谁取代了谁——两个标识都在，否则这行没有信息量', () => {
    const text = supersededText('old-1', 'new-2');

    expect(text).toContain('old-1');
    expect(text).toContain('new-2');
  });
});

describe('摘录切行', () => {
  it('掐掉尾部空行——文本文件本来就以换行收尾，照直切会凭空多一条空行', () => {
    expect(excerptLines('甲\n乙\n', 10)).toEqual(['甲', '乙']);
    expect(excerptLines('甲\n乙\n\n  \n', 10)).toEqual(['甲', '乙']);
  });

  it('中间的空行留着：它是内容的一部分，抹掉就是在改内容', () => {
    expect(excerptLines('甲\n\n乙', 10)).toEqual(['甲', '', '乙']);
  });

  it('按上限截断；没有摘录时一行都不给', () => {
    expect(excerptLines('一\n二\n三\n四', 2)).toEqual(['一', '二']);
    expect(excerptLines(undefined, 3)).toEqual([]);
    expect(excerptLines('', 3)).toEqual([]);
  });
});
