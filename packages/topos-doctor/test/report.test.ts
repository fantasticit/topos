/**
 * 措辞那一半。
 *
 * 这里断的是**结构**：几行、改一处事实动几行、两种状态说的是不是同一句话。
 * 逐字比对留在 `topos-cli` 那一侧——`topos doctor` 的输出是它的对外契约，
 * 搬家不许改动它一个字，那条用例在那边。
 */
import { describe, expect, it } from 'vitest';

import { doctorVerdict } from '@/facts.js';
import type { DoctorVerdict } from '@/facts.js';
import { VERDICT_LABELS, doctorReportLines } from '@/report.js';

import { factsWith } from '@/../test/fixtures/facts.js';

describe('报告的行结构', () => {
  it('插件声明的摘要与详情进入报告，原始载荷和归属键不作为正文输出', () => {
    const presentation = { label: '目录检查', summary: '已发现 3 项', detail: '可继续运行' };
    const lines = doctorReportLines(
      factsWith({
        plugins: {
          'fixture-owner:catalog': { presentation, secret: 'raw-payload-must-not-leak' },
        },
      }),
    );
    expect(lines.slice(4)).toEqual([
      `${presentation.label}：${presentation.summary}`,
      `  ${presentation.detail}`,
    ]);
  });
  /**
   * **出处必须自成一行，且沙箱占两行。**
   *
   * 三项来自不同层是常态（文件里配好端点、临时用环境变量换个模型），
   * 合并成一句"部分来自…"就没法排障了。
   */
  it('端点、出处、沙箱（两行）、技能各占自己的行', () => {
    expect(doctorReportLines(factsWith({})).length).toBe(5);
  });

  it('沙箱不可用时行数不变——少一行会让调用方的下标全错位', () => {
    expect(
      doctorReportLines(
        factsWith({ sandbox: { available: false, backend: undefined, enforcement: undefined } }),
      ).length,
    ).toBe(5);
  });

  /**
   * 改一处事实**只动一行**。
   *
   * 这条防的是"把几项揉进同一行"：揉在一起之后，界面想单独重画沙箱那一格就得
   * 重新解析文本，而解析文案正是本仓明令禁止的那条路。
   */
  it('只改技能这一项，只有技能那一行变', () => {
    const before = doctorReportLines(factsWith({}));
    const after = doctorReportLines(
      factsWith({
        plugins: { 'fixture:catalog': { presentation: { label: '目录', summary: '目录不可用' } } },
      }),
    );

    expect(before.filter((line, index) => line !== after[index]).length).toBe(1);
  });

  it('只改沙箱档位，只有沙箱那两行里的第一行变', () => {
    const before = doctorReportLines(factsWith({ sandbox: { enforcement: 'full' } }));
    const after = doctorReportLines(factsWith({ sandbox: { enforcement: 'partial' } }));

    expect(before.filter((line, index) => line !== after[index]).length).toBe(1);
  });
});

/**
 * **`doctorVerdict` 是唯一被直接摆到界面上的那个码。**
 *
 * 同一个文件里 `SettingSource` 早有 `SOURCE_LABELS`，`FailureCause` 有一整张措辞表，
 * 唯独这一档漏了——于是界面标题上出现的是「环境自检 · sandbox-unavailable」，
 * 一个英文标识拼进一句中文里。登记表写成全量 `Record`：union 里新增一档时编译当场红。
 */
describe('整体结论的中文说法', () => {
  const verdicts = Object.keys(VERDICT_LABELS) as readonly DoctorVerdict[];

  /**
   * 不是照着 `VERDICT_LABELS` 的键自证，而是**拿判定真给得出的那几个结论去查表**：
   * 判定多出一档而登记表没跟上时，这条会红。
   */
  it('判定真给得出的每一种结论都查得到说法', () => {
    const produced = [
      doctorVerdict(factsWith({})),
      doctorVerdict(
        factsWith({ sandbox: { available: false, backend: undefined, enforcement: undefined } }),
      ),
      doctorVerdict(
        factsWith({
          endpoint: { configured: false, missing: ['TOPOS_MODEL'], reachable: undefined },
        }),
      ),
      doctorVerdict(factsWith({ endpoint: { reachable: false } })),
    ];

    expect([
      new Set(produced).size,
      produced.filter((verdict) => VERDICT_LABELS[verdict] === undefined).length,
    ]).toEqual([4, 0]);
  });

  /** 两档说同一句话等于没分档：用户读完仍然不知道自己卡在哪一项。 */
  it('各档说法两两不同', () => {
    expect(new Set(verdicts.map((verdict) => VERDICT_LABELS[verdict])).size).toBe(verdicts.length);
  });

  /**
   * **没有一档把英文码原样搬进中文句子。** 这正是今天界面上那一行的病：
   * 「sandbox-unavailable」对用户不是信息，只是一段没被翻译的实现细节。
   */
  it('说法里不夹带英文标识', () => {
    expect(verdicts.filter((verdict) => /[A-Za-z]/.test(VERDICT_LABELS[verdict]))).toEqual([]);
  });
});

describe('分得开的那几组状态', () => {
  it('低于要求与达标不是同一句话', () => {
    const degraded = doctorReportLines(
      factsWith({ sandbox: { enforcement: 'partial', required: 'full' } }),
    );
    const met = doctorReportLines(
      factsWith({ sandbox: { enforcement: 'partial', required: 'partial' } }),
    );

    expect(degraded).not.toEqual(met);
  });

  it('拿到 partial 与拿到 full 不是同一句话——用户要能一眼分辨自己是哪一档', () => {
    expect(doctorReportLines(factsWith({ sandbox: { enforcement: 'partial' } }))).not.toEqual(
      doctorReportLines(factsWith({ sandbox: { enforcement: 'full' } })),
    );
  });

  it('技能发现失败与"一个技能都没有"不是同一句话', () => {
    expect(
      doctorReportLines(
        factsWith({
          plugins: {
            'fixture:catalog': { presentation: { label: '目录', summary: '目录不可用' } },
          },
        }),
      ),
    ).not.toEqual(doctorReportLines(factsWith({})));
  });

  it('未配置、可达、不可达三种端点状态两两不同', () => {
    const unconfigured = doctorReportLines(
      factsWith({
        endpoint: { configured: false, missing: ['TOPOS_MODEL'], reachable: undefined },
      }),
    );
    const reachable = doctorReportLines(factsWith({ endpoint: { reachable: true } }));
    const unreachable = doctorReportLines(factsWith({ endpoint: { reachable: false } }));

    expect(new Set([unconfigured[0], reachable[0], unreachable[0]]).size).toBe(3);
  });

  it('有技能与没技能不是同一句话', () => {
    expect(
      doctorReportLines(
        factsWith({
          plugins: {
            'fixture:catalog': { presentation: { label: '目录', summary: '已发现 2 项' } },
          },
        }),
      ),
    ).not.toEqual(doctorReportLines(factsWith({})));
  });

  /**
   * **不许出现"沙箱可用但档位是空白"。**
   *
   * 探测今天不会给出这种事实（可用则两项必然落实），但 `DoctorFacts` 是转出去的
   * 类型，宿主完全造得出来。一份报告"沙箱已启用"却把档位那一格印成空，
   * 比没有自检更糟——它让人以为自己受保护。
   */
  it('事实里缺了后端名或档位时，那一格印的是明说的占位，不是空白', () => {
    const line =
      doctorReportLines(
        factsWith({ sandbox: { available: true, backend: undefined, enforcement: undefined } }),
      )[2] ?? '';

    expect(line.includes('未知后端') && line.includes('未知')).toBe(true);
  });

  it('出处那一行随来源变——"我明明改了配置文件却没生效"要答得上来', () => {
    const fromFile = doctorReportLines(
      factsWith({
        endpoint: {
          sources: {
            userId: 'default',
            workspaceId: 'default',
            baseUrl: 'file',
            apiKey: 'file',
            model: 'file',
          },
        },
      }),
    );

    expect(fromFile[1]).not.toBe(doctorReportLines(factsWith({}))[1]);
  });
});
