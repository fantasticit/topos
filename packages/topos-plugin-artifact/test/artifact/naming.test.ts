/**
 * **名字没带扩展名时，谁来补、按什么补。**
 *
 * 这一层守的是一次真实的交付事故：一张 PNG 以「南京城市文化插画」为名交付出去，
 * 字节是合法 PNG，界面却只能显示一个图标——因为名字没有后缀，媒体类型退成
 * `application/octet-stream`，预览无从下手。工具回执当时**已经认出它是 image/png**
 * 却照样放行，错误直到用户点开才暴露。
 *
 * 补名的顺序不是随便排的：
 *
 *  1. **名字自己带了扩展名 → 一个字不动。** 既有裁决（`artifact-write.ts` 文件头）
 *     说的「原样落盘、不猜意图」守的就是这一格：调用方声明了格式，轮不到这里改。
 *  2. **来源文件的扩展名。** `path` 那条路上，产生这份内容的人已经在别处声明过格式，
 *     那是比魔数更具体的事实——`.svg`、`.csv`、`.md` 都没有魔数，只有它说得出。
 *  3. **内容的魔数。** 来源也没有扩展名时（`Bash` 生成的 `out/chart`），字节自己说。
 *  4. **都答不上来 → 不补。** 猜是禁止的；这一格由调用方在回执里被告知。
 */
import { describe, expect, it } from 'vitest';

import { completeArtifactName, hasPlausibleExtension, inferMediaType } from '@/artifact';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]);
const TEXT = new TextEncoder().encode('这是一段正文，没有任何魔数。');

describe('媒体类型：名字优先，内容兜底', () => {
  /**
   * **名字赢**，哪怕内容说的是另一回事。调用方的声明是显式的，魔数是推断的——
   * 一份被刻意命名为 `.bin` 的 PNG，用户要的就是 `.bin`。
   */
  it('名字认得出：按名字，不看内容', () => {
    expect(inferMediaType('图.svg', PNG)).toBe('image/svg+xml');
    expect(inferMediaType('汇报.pptx', ZIP)).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
  });

  /** 事故那一格：名字答不出来的时候，字节答得出来。 */
  it('名字答不出：按内容', () => {
    expect(inferMediaType('南京城市文化插画', PNG)).toBe('image/png');
  });

  it('名字与内容都答不出：落到 octet-stream，这不是失败', () => {
    expect(inferMediaType('随手记', TEXT)).toBe('application/octet-stream');
  });

  /** 后缀不认识但内容认得出，同样该由内容说话——`.dat` 装着一张 PNG 是真实形态。 */
  it('后缀不在表里、内容认得出：按内容', () => {
    expect(inferMediaType('导出.dat', PNG)).toBe('image/png');
  });
});

describe('补全扩展名', () => {
  it('名字已经带了扩展名：一个字不动', () => {
    expect(completeArtifactName('插画.png', PNG)).toEqual({ name: '插画.png' });
    // 名字说 .txt、内容是 PNG —— 照样不动。改它就是猜调用方的意图。
    expect(completeArtifactName('插画.txt', PNG)).toEqual({ name: '插画.txt' });
  });

  /*
   * **名字以点收尾时不许补出两个点。**
   *
   * `extensionOf('报告.')` 返回空串（点后面什么都没有），于是这一层判定"没带扩展名"
   * ——判得对，接着却当成"名字里没有点"直接又拼了一个，落地是 `报告..png`。
   * 那个名字会原样进资料库、进文件系统、进用户看到的每一处。
   *
   * 收尾的点**就是分隔符本身**：补的是它后面缺的那一截。
   */
  it('名字以点收尾：补在那个点后面，不再多加一个', () => {
    expect(completeArtifactName('报告.', PNG)).toEqual({ name: '报告.png', added: 'png' });
    // 连着几个点同理：多出来的点不是我们加的，一个字不动。
    expect(completeArtifactName('报告..', PNG)).toEqual({ name: '报告..png', added: 'png' });
  });

  it('名字没带、内容认得出：按内容补', () => {
    expect(completeArtifactName('南京城市文化插画', PNG)).toEqual({
      name: '南京城市文化插画.png',
      added: 'png',
    });
  });

  /**
   * **来源的扩展名排在魔数前面**：`.svg` / `.csv` / `.md` 这些没有魔数，只有来源说得出；
   * 而来源与内容真撞上的时候（`.jpeg` 的文件里装着 PNG），来源是人写下的声明，
   * 这一层没有资格推翻它。
   */
  it('名字没带、来源文件带了：按来源补', () => {
    expect(completeArtifactName('趋势图', TEXT, 'scratch/chart.svg')).toEqual({
      name: '趋势图.svg',
      added: 'svg',
    });
  });

  it('来源也没带扩展名：退回按内容补', () => {
    expect(completeArtifactName('趋势图', PNG, 'scratch/tmp-8f3a')).toEqual({
      name: '趋势图.png',
      added: 'png',
    });
  });

  /** 名字里的层级是有意义的（`report/2024/q1`），补扩展名不许把它压平。 */
  it('带层级的名字：补在最后一段上，层级原样', () => {
    expect(completeArtifactName('report/2024/q1', TEXT, 'tmp.csv')).toEqual({
      name: 'report/2024/q1.csv',
      added: 'csv',
    });
  });

  it('谁都答不出来：不补，也不报错', () => {
    expect(completeArtifactName('随手记', TEXT)).toEqual({ name: '随手记' });
  });

  /**
   * **来源那一格是不可信输入**：`.tar.gz.bak.2024` 这类长尾、以及点后面根本不是扩展名
   * 的形态（`报告 v1.2 终稿`），补上去只会造出一个更难看懂的名字。只收保守的一类。
   */
  it('来源的后缀不像扩展名：不采信', () => {
    expect(completeArtifactName('报告', TEXT, 'scratch/报告 v1.2 终稿')).toEqual({ name: '报告' });
    expect(completeArtifactName('报告', TEXT, 'scratch/x.thisisnotanextension')).toEqual({
      name: '报告',
    });
  });

  /**
   * 隐藏文件（`.gitignore`）整个就是"名字"，不是"空名字 + 扩展名"——`extensionOf` 的
   * `dot <= 0` 守的就是这一格。因此内容认得出时它照样会被补成 `.gitignore.png`
   * （如实记着这个行为，别写一句"不会被改写"的假话）；把那道判断改成 `dot < 0`，
   * 这个名字就会被读成"扩展名是 gitignore"，于是一个字都不补——这条用例杀的是那个变异。
   */
  it('以点开头的名字：整名当成没有扩展名，内容认得出就往后接', () => {
    expect(completeArtifactName('.gitignore', PNG)).toEqual({
      name: '.gitignore.png',
      added: 'png',
    });
    expect(completeArtifactName('.gitignore', TEXT)).toEqual({ name: '.gitignore' });
  });

  /**
   * **版本号不是扩展名，但这一层不敢据此改名。**
   *
   * `方案 v2.1` 的点后面是 `1`：说它是扩展名不对，说它一定不是也没有依据。改名不可逆，
   * 因此存疑不动——名字原样落盘。出声那一侧判据不同（`hasPlausibleExtension`），
   * 由它把风险说给调用方，两边合起来才是完整的一格。
   */
  it('名字里带版本号那种点：不补名（改名不可逆，存疑不动）', () => {
    expect(completeArtifactName('方案 v2.1', PNG)).toEqual({ name: '方案 v2.1' });
    expect(completeArtifactName('报告 2024.10', PNG)).toEqual({ name: '报告 2024.10' });
  });
});

describe('这个名字看得出格式吗', () => {
  it('像扩展名的才算', () => {
    expect(hasPlausibleExtension('报告.md')).toBe(true);
    expect(hasPlausibleExtension('report/2024/q1.csv')).toBe(true);
  });

  /**
   * 这几种此前都被 `extensionOf(name) !== ''` 读成"已经声明过格式了"，于是回执一个字
   * 都不说——事故换了个名字形态又回来了：`方案 v2.1` 加一张 PNG，落盘之后照样打不开。
   */
  it('版本号的尾巴、长得不像扩展名的尾巴，都算没有', () => {
    expect(hasPlausibleExtension('方案 v2.1')).toBe(false);
    expect(hasPlausibleExtension('报告 2024.10')).toBe(false);
    expect(hasPlausibleExtension('x.thisisnotanextension')).toBe(false);
    expect(hasPlausibleExtension('随手记')).toBe(false);
    expect(hasPlausibleExtension('.gitignore')).toBe(false);
  });
});
