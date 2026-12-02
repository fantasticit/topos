/**
 * **预览失败说几遍**：轮次内说一遍是既有纪律，本文件加的是「跨轮说几遍」。
 *
 * ## 原来的样子
 *
 * `external-presentation.ts` 的去重按**轮次**收口：`Map<instructionId, Set<file>>`，
 * 而每轮收尾时 `forget(view.instruction)` 把那一轮的记录整个删掉。于是同一个文件
 * 在第二轮、第三轮各被完整播报一次——用户实测截图里 `SKILL.md` 连着出现三遍，
 * 每遍都是同一段九十来字的三段式长文案。
 *
 * 那条去重的注释自己写着「说一遍是交代，说二十四遍是噪音」，只是这条纪律**只落实
 * 到了轮次内**。
 *
 * ## 判据不是「原因会不会变」，是「有没有证据表明情况变了」
 *
 * 第一版写的是前者，**立论垮在「超过预览上限」上**：授权范围是用户那一侧的静态配置，
 * 而文件大小是**这位 Agent 自己正在改的东西**。turn 2 写到 20 MB 报一次、turn 4 裁到
 * 2 MB 正常发布、turn 6 又涨回 20 MB——按「原因不会变」压掉第三次，用户看到的是预览
 * 无声无息停止更新，而 `control/rules/ux-design-principles.md` 把这种降级判为不可接受。
 *
 * 改成：**同一个文件后来成功发布过就把账清掉**（`forgetFile`）。没成功过就是「没有
 * 任何证据表明情况变了」，再说一遍确实只是噪音；成功过一次，下一次失败就是新消息。
 * 读取出错仍按轮次计——它可能这次就好了，一起压掉会让用户以为这一轮没出问题。
 *
 * 分类靠**错误类型**而不是错误正文，且记账键用同一个判据给出的 tag，不用 `error.name`
 * 那个可写字符串：按正文或按可写属性认，改一次就会让整条分流悄悄失效，且没有任何报错。
 */
import { describe, expect, it } from 'vitest';

import {
  ExternalFileOutOfScopeError,
  ExternalFileTooLargeError,
  createFileNoticeGate,
} from '@/node/file-notice.js';

const OUT_OF_SCOPE = new ExternalFileOutOfScopeError('/elsewhere/SKILL.md');
/** 错误带的是 realpath 之后的 target，与 `publishExternalFile` 成功时回的 `source` 同值。 */
const TOO_LARGE = new ExternalFileTooLargeError('/elsewhere/huge.bin', 16);
const UNREADABLE = new Error('EBUSY: resource busy or locked');

describe('预览失败的播报闸门', () => {
  it('同一轮里同一个文件只说一遍——既有纪律，不许退', () => {
    const gate = createFileNoticeGate();

    const said = [1, 2, 3].map(() =>
      gate.shouldWarn('task', 'turn-1', 'SKILL.md', UNREADABLE, 'mention'),
    );

    expect(said).toEqual([true, false, false]);
  });

  /**
   * **注意 `forgetTurn` 不是这条成立的原因。** 可重试那一档的桶键就是轮次本身，
   * 换一轮天然换桶——把 `forgetTurn` 改成空函数，本文件一条都不会红（实测）。
   * 它只负责不让旧桶一直占着内存。这里照实按真实调用顺序写，但断的是「换轮重报」。
   */
  it('换了一轮，读取出错重新说一遍——它可能这次就好了', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', 'SKILL.md', UNREADABLE, 'mention')).toBe(true);
    gate.forgetTurn('turn-1');

    expect(gate.shouldWarn('task', 'turn-2', 'SKILL.md', UNREADABLE, 'mention')).toBe(true);
  });

  /** 本次改动的靶心。 */
  it('换了一轮，不在授权目录仍然不说第二遍——配置没动，结果不会变', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', 'SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(true);
    gate.forgetTurn('turn-1');

    expect(gate.shouldWarn('task', 'turn-2', 'SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(false);
    expect(gate.shouldWarn('task', 'turn-3', 'SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(false);
  });

  it('超过预览上限，在没成功过之前也只说一次', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      true,
    );
    gate.forgetTurn('turn-1');

    expect(gate.shouldWarn('task', 'turn-2', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      false,
    );
  });

  /**
   * **本次改动的靶心。** 文件大小不是用户那一侧的配置，是 Agent 自己在改的东西：
   * 写大 → 裁小（成功）→ 又写大，第三次必须重新说，否则用户看到的是预览无声无息
   * 停止更新——那比多说一遍糟得多。
   */
  it('成功发布过之后再失败，重新说一遍', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      true,
    );
    // 这一轮它被裁小了、正常发布——「情况变了」的唯一可观察信号。
    gate.forgetFile('task', '/elsewhere/huge.bin', 'mention');

    expect(gate.shouldWarn('task', 'turn-2', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      true,
    );
  });

  /**
   * 记账认的是错误自己带的那个路径（`publishExternalFile` 判定与抛错用的都是
   * `realpath` 之后的 target），不是模型写下的原始串——否则 `./SKILL.md` 与绝对路径
   * 会记成两条账、警告说两遍，而屏幕上那两句因为只显示叶子名**一模一样**。
   */
  it('同一个文件的两种写法合成一条账', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', './SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(true);

    expect(gate.shouldWarn('task', 'turn-2', '/elsewhere/SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(
      false,
    );
  });

  /**
   * **认领判据本身就带 provenance，账本必须跟着分。**
   *
   * `claimableFile(scope, target, provenance)` 对同一个越界文件给的答案不一样：被**写**
   * 可以放行（对话任务 `access` 未设时不受限），在正文里被**提及**仍会拒。不分桶的话，
   * 「写成功了」会把「提及被拒」的账一并清掉，于是每一轮先 write 后 mention 都重新播报
   * ——原症状原样回来，而且屏幕上自相矛盾：文件刚进资料库，紧接着说它不在授权范围内。
   */
  it('写成功不构成「提及也可以了」的证据——两个 provenance 各记各的账', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', '/elsewhere/SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(
      true,
    );
    // 同一轮它以 write 的身份被认领成功了。
    gate.forgetFile('task', '/elsewhere/SKILL.md', 'write');

    expect(gate.shouldWarn('task', 'turn-2', '/elsewhere/SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(
      false,
    );
  });

  /** 大小上限与谁引用它无关（`stat` 出来的字节数不看 provenance），那一档不分桶。 */
  it('超过上限那一档与 provenance 无关，写成功就清账', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      true,
    );
    gate.forgetFile('task', '/elsewhere/huge.bin', 'write');

    expect(gate.shouldWarn('task', 'turn-2', '/elsewhere/huge.bin', TOO_LARGE, 'mention')).toBe(
      true,
    );
  });

  /**
   * **静态原因按任务收口，不是按进程**。两个任务各自有自己的授权范围，前一个任务
   * 交代过的事，对另一个任务的用户来说是新消息。
   */
  it('另一个任务从头说起', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task-a', 'turn-1', 'SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(true);

    expect(gate.shouldWarn('task-b', 'turn-1', 'SKILL.md', OUT_OF_SCOPE, 'mention')).toBe(true);
  });

  /**
   * 同一个文件先撞授权范围、后撞大小上限，是两件不同的事、两个不同的下一步，
   * 各说一次。键里带着原因类型正是为此。
   */
  it('同一个文件的两种静态原因各说一次', () => {
    const gate = createFileNoticeGate();

    expect(gate.shouldWarn('task', 'turn-1', 'a.bin', OUT_OF_SCOPE, 'mention')).toBe(true);

    expect(gate.shouldWarn('task', 'turn-1', 'a.bin', TOO_LARGE, 'mention')).toBe(true);
  });
});
