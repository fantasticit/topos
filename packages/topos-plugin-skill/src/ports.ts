/**
 * 技能这一块消费的端口。
 *
 * 它此前是 `@topos/core` 的 `tools/ports.ts` 里的一员，与 `WorkspaceFs` /
 * `ProcessRunner` 并列。搬过来的判据与别处一字不差：**core 既不再有 `Skill` 这个
 * 工具，也不再有 `WorkspaceContext.skills` 这个字段**，端口留在那边就是一个没有
 * 消费者的类型。
 */

/** 技能正文的来源。技能是什么、放在哪，由宿主决定；工具只负责按名取。 */
export interface SkillSource {
  /** 取技能正文；没有这个名字时返回 `null`——「没有」是正常状态，不是异常。 */
  load(name: string): Promise<string | null>;
  /** 已登记的技能名，用于未知名时给出可读的可选项。 */
  list(): Promise<readonly string[]>;
  /**
   * 这份技能**落在磁盘的哪个目录**。给不出就不给（内存来源、远端来源）。
   *
   * 存在的理由只有一个：Agent Skills 的通行形态是「SKILL.md + scripts/」，正文里写的是
   * `"$SKILL_ROOT/scripts/x.sh"`。只回正文的话，模型拿到一句相对谁都不知道的路径——
   * 而技能可能来自用户家目录，也可能来自本包的内置资产（两者由 overlay 合并），
   * 它没有任何办法自己推出来。这类技能因此装了等于没装。
   *
   * **可选方法**：不是每种来源都有目录，而"没有目录"不该逼着每个实现编一个出来。
   */
  dirOf?(name: string): Promise<string | null>;
}
