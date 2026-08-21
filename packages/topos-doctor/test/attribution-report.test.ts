/**
 * 失败归因的**措辞那一半**。
 *
 * 与 `report.test.ts` 同一条规矩：这里断的是**结构**（每一类都有话说、两类说的不是
 * 同一句话、收到的码有没有原样带出去），不逐字比对任何一句中文。文案是会改的，
 * 而判定不该跟着改——这正是它与 `attribution.ts` 分成两个文件的理由。
 */
import { describe, expect, it } from 'vitest';

import { failureRemedyOf } from '@/attribution-report.js';
import { FAILURE_CAUSES } from '@/attribution.js';
import type { FailureCause } from '@/attribution.js';

const remedies = FAILURE_CAUSES.map((cause: FailureCause) => failureRemedyOf({ cause }));

/**
 * 全部会进到用户眼里的句子。
 *
 * 「认不出」那两档**另外再取一次带码的**：那半句是拼出来的，而拼接同样是给人看的话。
 */
const userFacingText = [
  ...remedies,
  failureRemedyOf({ cause: 'unrecognized-run-error', runErrorCode: 'SOME_FUTURE_LOOP_CODE' }),
  failureRemedyOf({ cause: 'tool-execution-impossible', toolErrorCode: 'some-future-tool-code' }),
].flatMap((remedy) => [remedy.what, ...remedy.next]);

/**
 * **这几句话进的是纯文本节点，不是 Markdown。**
 *
 * 两个消费者（诊断页与运行明细卡）都直接把 `what` / `next` 摆进 `<p>` 与 `<li>`，
 * 整条链上没有一处渲染器。写下 `**` 或反引号，用户屏幕上看到的就是那几个符号本身——
 * 而"强调"这件事，中文用语序做得比星号好。
 */
describe('措辞进的是纯文本节点', () => {
  it('没有一句话带 Markdown 的强调符', () => {
    expect(userFacingText.filter((text) => text.includes('**'))).toEqual([]);
  });

  it('没有一句话带反引号——它不会变成代码块，只会原样显示', () => {
    expect(userFacingText.filter((text) => text.includes('`'))).toEqual([]);
  });

  /**
   * **中文正文里用「」，不用 ASCII 直引号。**
   *
   * 与上面两条同一层：这几句话原样进纯文本节点，而 `"` 在中文里是个西文符号——
   * 它前后不带空格地夹在汉字之间，排版上比 `「」` 挤，且与代码/标识的引用混同。
   *
   * 这条不是洁癖：本文件自己的注释里早就写着「引号用「」而不是反引号：这句话进的是
   * 纯文本节点」——**意识是有的，只是 `REMEDIES` 表的正文没跟上**。一条机检比一句
   * 注释管用，因为下一个人加一档根因时不会先去读注释。
   */
  it('没有一句话带 ASCII 直引号——中文正文用「」', () => {
    expect(userFacingText.filter((text) => text.includes('"'))).toEqual([]);
  });
});

describe('每一类根因都有话说', () => {
  it.each(FAILURE_CAUSES.map((cause) => [cause] as const))('%s 说得出发生了什么', (cause) => {
    expect(failureRemedyOf({ cause }).what.length).toBeGreaterThan(0);
  });

  it.each(FAILURE_CAUSES.map((cause) => [cause] as const))('%s 说得出下一步', (cause) => {
    expect(failureRemedyOf({ cause }).next.length).toBeGreaterThan(0);
  });

  /**
   * **两类不许说同一句话。** 归因的全部价值就在于把"整轮停了"拆成互不相同的下一步；
   * 措辞一旦重合，用户读到的就还是那句什么都没说的"运行失败了"。
   */
  it('各类的说法两两不同', () => {
    expect(new Set(remedies.map((remedy) => remedy.what)).size).toBe(FAILURE_CAUSES.length);
  });

  /**
   * **下一步也必须两两不同，不只是那句「发生了什么」。**
   *
   * 上一条只钉住 `what`：两档完全可以各写一句不同的描述，却给出逐字相同的
   * `next`——而用户真正照着做的是 `next`。死路与预算耗尽正是最容易被写成同一套
   * 建议的一对（都长得像"它失败了很多次"），而它们的下一步恰好相反：一个是去读
   * 工具输出把那件事解决掉，另一个是这条路根本走不通、得换一件事或改配置。
   */
  it('各类的下一步两两不同——用户照着做的是它，不是那句描述', () => {
    expect(new Set(remedies.map((remedy) => remedy.next.join('\n'))).size).toBe(
      FAILURE_CAUSES.length,
    );
  });
});

describe('沙箱那一档的下一步不在这里重写', () => {
  /**
   * 「本机没有可用沙箱后端时该去配什么」按平台分叉，那段话已经写在宿主的
   * `sandboxRemedyOf` 里了。本表**不重写它**，只把标志立起来让消费者接上去——
   * 同一件事两处措辞的下场是两个客户端教用户去做不同的事。
   */
  it('只有「本机没有可用后端」这一类要去接平台那句话', () => {
    const flagged = FAILURE_CAUSES.filter(
      (cause) => failureRemedyOf({ cause }).needsPlatformSandboxRemedy,
    );

    expect(flagged).toEqual(['sandbox-unavailable']);
  });
});

describe('不许建议用户去做他已经做过的那件事', () => {
  /**
   * **`sandbox-not-confinable` 这一档的前提就是「已经在完全访问下」。**
   *
   * 它从前的下一步写着「要不受限地跑，显式选择完全访问模式」——而用户选的就是它。
   * 用户实测拿到的那段输出因此是自相矛盾的：宿主先发一条「这一轮命令不经沙箱」，
   * 紧接着这句话让他去选一个他已经选了的东西。这种提示比没有提示更糟，它把人推去
   * 反复确认一个本来就对的设置，而真正的缺陷在别处（命令工具当时没有那条直接启动
   * 原命令行的分支，见 core 的 `bash-unconfined.test.ts`）。
   *
   * 对照组是 `sandbox-unavailable`：那一档用户可能还在受限模式下，让他去选完全访问
   * 是一句有效的建议，所以这条只钉住不受限那一档。
   */
  it('不受限那一档不会让用户再去选一遍完全访问', () => {
    const remedy = failureRemedyOf({ cause: 'sandbox-not-confinable' });

    expect([remedy.what, ...remedy.next].filter((text) => text.includes('完全访问'))).toEqual([]);
  });

  it('对照：本机没有可用后端那一档仍然说得出完全访问是条出路', () => {
    const remedy = failureRemedyOf({ cause: 'sandbox-unavailable' });

    expect(remedy.next.some((text) => text.includes('完全访问'))).toBe(true);
  });
});

describe('认不出的东西要原样出现在话里', () => {
  it('认不出运行错误码时，收到的那个字符串原样进措辞', () => {
    const remedy = failureRemedyOf({
      cause: 'unrecognized-run-error',
      runErrorCode: 'SOME_FUTURE_LOOP_CODE',
    });

    expect(remedy.what).toContain('SOME_FUTURE_LOOP_CODE');
  });

  it('认不出工具错误码时，收到的那个字符串原样进措辞', () => {
    const remedy = failureRemedyOf({
      cause: 'tool-execution-impossible',
      toolErrorCode: 'some-future-tool-code',
    });

    expect(remedy.what).toContain('some-future-tool-code');
  });

  /**
   * 一个码都没有时**不许留下半句悬着的话**（"收到的是：" 后面什么都没有）。
   * 缺省是允许的，那就该说成"没留下"，而不是把空字符串拼进一对引号里。
   */
  it('没有码可带时，措辞里不会出现空着的引号', () => {
    expect(failureRemedyOf({ cause: 'unrecognized-run-error' }).what).not.toContain('「」');
  });
});

describe('措辞只由归因决定', () => {
  /**
   * 措辞**只看根因**，不看归因里别的任何一格。这条不是巧合，是这一半存在的理由：
   * 判定看码不看文案，措辞看判定不看日志，整条链上没有一处读得到 `session.notice.message`
   * ——而"读不到"这件事，链条最上游由 `RunFailureInput` 的签名扛着（那里根本没有装
   * 一句人话的字段）。
   */
  it('同一类根因换个 runId 与时刻，说的还是同一句话', () => {
    expect(failureRemedyOf({ cause: 'model-call-failed', runId: 'run-9', at: 1 })).toEqual(
      failureRemedyOf({ cause: 'model-call-failed' }),
    );
  });
});
