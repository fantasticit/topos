/**
 * 自救提醒的**正文本身**（纯函数那一半）。
 *
 * 循环什么时候发它、发几条，在 `test/loop/failure-guidance.test.ts`；这里只管
 * "发出来的那段话说了什么"。分文件是因为被测的源文件分属两处
 * （`src/session/failure-guidance.ts` 与 `src/loop/step.ts`），而测试目录镜像 `src/`。
 *
 * **断的不是措辞。** 措辞随时会改，断它等于把用例变成文案的复印件（本仓还有一条
 * `topos/no-presentation-assertion` 盯着这种写法）。这里断的是三件不随措辞变的事：
 * 数字进得去、两档说的不是同一件事、越界不塌。
 */
import { describe, expect, it } from 'vitest';

import {
  FAILURE_GUIDANCE_THRESHOLDS,
  failureGuidanceEvent,
  projectFailureGuidance,
} from '@/session/failure-guidance';

describe('提醒正文', () => {
  it('写着已用多少、上限多少，并带上最近几次的错误码', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
      recentCodes: ['command-failed', 'timeout'],
    });

    expect(event.payload.text).toContain('6/12');
    expect(event.payload.text).toContain('command-failed');
  });

  it('没有码可报时那一句整段不出现，不编一句「错误码未知」', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 9,
      limit: 12,
      level: 1,
      budget: 'tool',
      recentCodes: [],
    });

    expect(event.payload.text).toContain('9/12');
    expect(event.payload.text).not.toContain('错误码');
  });

  /*
   * **两档要求的动作相反**：前一档是"先停下来查"，后一档是"把手里的东西交出去"。
   *
   * 断言落在"这两段文本必须不同"而不是具体措辞上——一档说不完两件事，
   * 而"两档不是同一句话"正是这个设计的实质。
   */
  it('两档说的不是同一件事', () => {
    const shared = { runId: 'r', used: 6, limit: 12, budget: 'tool', recentCodes: [] } as const;

    const diagnose = failureGuidanceEvent({ ...shared, level: 0 });
    const wrapUp = failureGuidanceEvent({ ...shared, level: 1 });

    expect(diagnose.payload.text).not.toBe(wrapUp.payload.text);
  });

  /*
   * **两份预算给的是两套可执行建议，不只是换个名词。**
   *
   * 这一条被独立评审连着抓了三轮，每一轮的教训不同：
   *
   *  1. `guide()` 只盯主预算，一次纯超时的运行到死收不到一个字；
   *  2. 改成两份都看了，但正文只换了抬头那个标签——而文档已经写着"两份的下一步不同"。
   *     纯超时的运行收到的仍是"去读退出码与标准错误的原文"，而超时进程的退出码是
   *     `null`、标准错误常常整段是空的；
   *  3. 正文真分叉了，**但这组断言只钉住了四个词**——把两个槽整段掏空成
   *     `{ tool: '标准错误。', retryable: '墙钟后台。' }`，全仓 3327 条一条不红。
   *     断言"比 `not.toBe` 强 4 个 bit"，而提交信息把它说成守住了建议的实质。
   *
   * 所以下面钉的是**每一套里真正承载动作的那几个片段**，不是随便挑一个词。
   * 判断标准：掏空任意一个槽必须红。
   */
  it('主预算那套给的是「读报错、查现场、根因说不通就报结论」', () => {
    const shared = { runId: 'r', used: 6, limit: 12, level: 0, recentCodes: [] } as const;

    const text = failureGuidanceEvent({ ...shared, budget: 'tool' }).payload.text;

    for (const beat of ['换过两种以上写法', '标准错误', '权限不足']) {
      expect(text).toContain(beat);
    }
    // 墙钟是超时那一档的事，混进来就说明两套又合流了。
    expect(text).not.toContain('墙钟');
  });

  /*
   * **超时那套只许推荐每个部署都给得了的动作。**
   *
   * 第一版分叉推荐了"给更长的墙钟"与"放到后台去跑"，下一轮评审逐条证伪：前者在默认
   * 路径上是空操作（工具那一格是 `Math.min(模型给的, 部署封的顶)`，没自己调短过时
   * 照做会被夹回原值、白等一个完整墙钟、再记一次超时）；后者那一格入参只在装配点接了
   * 长驻进程注册表时才进 schema，而其中一个组合根没接，模型照着填会被静默忽略。
   *
   * 所以这里既钉"说了什么"，也钉**"不许再说什么"**——后者才是那次教训的落点。
   */
  it('超时那套给的是「判断为什么慢、缩小范围、换更快的路」，且不推荐给不了的动作', () => {
    const shared = { runId: 'r', used: 6, limit: 12, level: 0, recentCodes: [] } as const;

    const text = failureGuidanceEvent({ ...shared, budget: 'retryable' }).payload.text;

    for (const beat of ['为什么慢', '缩小', '更快的路', '墙钟']) {
      expect(text).toContain(beat);
    }
    // "去读标准错误的原文"对一个被墙钟收走的进程无效。
    expect(text).not.toContain('标准错误');
    // 后台那条整句删掉了：按能力有无分别措辞需要这一层认识装配，而它不认识。
    expect(text).not.toContain('后台');
    // 「放宽墙钟」整句删掉了：默认路径上它是空操作（上限由部署封顶），而「若你此前
    // 调短过」是一段假想的前情——模型读到就会去找自己没做过的事。
    expect(text).not.toContain('放宽');
    expect(text).not.toContain('调短');
  });

  /*
   * 第二档两份的**要求**相同（把手里的东西交出去），但"再拖下去会怎样"不同：
   * 一份烧模型调用，一份烧用户的墙钟。后者要说出口，否则读不出紧迫性来自哪里。
   *
   * 同样钉片段而不是钉"两段不同"——这一格此前整段掏空零红。
   */
  it('两档的第二档警告的是两件不同的代价', () => {
    const shared = { runId: 'r', used: 9, limit: 12, level: 1, recentCodes: [] } as const;

    const tool = failureGuidanceEvent({ ...shared, budget: 'tool' }).payload.text;
    const retryable = failureGuidanceEvent({ ...shared, budget: 'retryable' }).payload.text;

    // 术语与 `22-errors.md` 同一个：那一节定义的是「失败次数上限」，这里不另叫「预算」。
    for (const beat of ['失败次数', '轮次']) {
      expect(tool).toContain(beat);
    }
    // 「用户此刻已经等了很久」是一句编出来的处境，删掉；紧迫性由「墙钟」那半句承担。
    for (const beat of ['超时次数', '墙钟']) {
      expect(retryable).toContain(beat);
    }
    expect(retryable).not.toContain('等了很久');
    expect(tool).not.toContain('墙钟');
    // 两档共同的那一半（把结论交出去）在两份里都还在。
    for (const text of [tool, retryable]) {
      expect(text).toContain('整理成结论交出去');
    }
  });

  it('档位越界时退回最后一档，且剩余次数不会变成负数', () => {
    const beyond = failureGuidanceEvent({
      runId: 'r',
      used: 99,
      limit: 12,
      level: FAILURE_GUIDANCE_THRESHOLDS.length + 5,
      budget: 'tool',
      recentCodes: [],
    });

    expect(beyond.payload.text.length).toBeGreaterThan(0);
    expect(beyond.payload.text).toContain('剩余 0 次');
  });
});

describe('投影', () => {
  /*
   * **D3 的逐字比对在 `test/session/model-visible.test.ts`**（那条机检扫全部注册键，
   * 且自带一个"钓鱼投影器"证明它咬得住）。这里只钉一件它管不着的事：
   * 投影产物的正文与事件里那一段**是同一个字符串**，而不是恰好长得像。
   */
  it('投影的正文逐字取自事件，不是投影时拼出来的', () => {
    const event = failureGuidanceEvent({
      runId: 'r',
      used: 6,
      limit: 12,
      level: 0,
      budget: 'tool',
      recentCodes: ['command-failed'],
    });

    const projection = projectFailureGuidance(event);

    expect(projection.kind).toBe('message');
    expect(projection.content).toEqual([{ kind: 'text', text: event.payload.text }]);
  });
});
