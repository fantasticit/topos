# 任务

- [x] 1.1 `packages/topos-plugin-subagent/src/child.ts`：`toolExtensions` / `extraTools` 置空
- [x] 1.2 `packages/topos-plugin-team/src/member.ts`：同上（**两段各写各的代码**，
      只修一处时宿主那 7 条走成员路径的用例仍然全红）
- [x] 1.3 两个包各一份用例，且**两半分开测**：一组把工具装在 `toolExtensions` 上、
      另一组装在 `extraTools` 上——合起来测就分不出是哪一半在起作用
- [x] 1.4 每组都配一条「那个工具确实还在专家手里」：把 `tools` 清空同样能让
      「只有一个」那条绿，而那会把能力一起弄没，现象从"派不出去"变成"派出去了但不会用"
- [x] 1.5 变异检验：分别撤掉 `toolExtensions` / `extraTools` 那一行，各只红对应那一组

## 已知口子

- **规矩靠两处各记一次，没有结构性保证。** 今天只有两个派生运行的装配处
  （`child.ts` / `member.ts`），第三个出现时没有任何东西会提醒它。做成结构性的
  （比如由 core 提供一个"派生配置"构造器）要先统一那两处不同的形状，不在本次范围里。
- **`inheritedTools` 里的工具实例绑在父运行的闭包上。** 子代理跑在自己的会话上
  （`childSessionIdOf`），今天所有扩展绑的都是工作区（同一个），所以等价；某个扩展
  哪天绑到会话粒度的状态上，这条就不再成立。
