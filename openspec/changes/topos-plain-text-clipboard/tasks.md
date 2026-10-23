# 任务

- [x] 红：三条用例（技能源码面粘 SKILL.md、提示词格粘两段式正文、从提示词格复制出去），
      实测交出来的是 `---\nname: x\n---\n# 标题\n正文第一段\n正文第二段`——YAML 头与
      段落之间的空行全没了。
- [x] 绿：抽 `@topos/ui` 的 `plain-text-clipboard.ts`（粘进来的解析 + 复制出去的分隔符），
      三个编辑器一起接上。
- [x] 接线：`ComposerEditor` 原本那份本地实现删掉、改取共享的一份——否则这次修完仍是
      两份副本，下次只会改到其中一份。
- [x] 变异检验：把共享解析的 `split(/\r\n?|\n/)` 改回 `split(/(?:\r\n?|\n)+/)` → 红 6 条；
      逐字节还原。
- [x] 独立 review 之后补齐守护面：
  - **技能源码面的复制端此前零守护**——把它那行 `coreExtensionOptions` 删掉，全量 3357 条
    照样全绿。而它正是三处里唯一会落盘、也是「只有复制到产品之外才现形」的那一处。
    补用例后同一变异红 1 条。
  - 共享规则住在 `@topos/ui` 却一条用例都不在那个包：补
    `packages/topos-ui/test/shared/ui/plain-text-clipboard.test.ts` 八条，直接测拆段本身
    （连续多空行、开头 / 结尾空行、只有空白的行、CRLF、SKILL.md、引用与空行混排）。
  - 用例按被测源镜像拆成两份：`test/features/skill-catalog/ui/asset-source-clipboard.test.tsx`
    与 `test/shared/ui/mention-text-area-clipboard.test.tsx`。
- [x] 回归：`@topos/app` 472 文件 / 3360 条、`@topos/ui` 20 条全绿；两包 typecheck 与
      lint 干净。
- [ ] 推送门禁。

## 不涉及界面

**页面、组件、布局、导航、交互、状态反馈、权限提示、用户文案一条都没碰**，改的是粘进来的
内容保真，因此没有 UX 初稿（判断依据是 `control/rules/ux-design-workflow.md` 的适用范围那一段）。
说「一个像素都没动」是不准的：粘完段落数变了，编辑器高度自然跟着变——但那是内容变化的
结果，不是界面设计的改动。

## 已知口子

- 插入点的 marks 不继承：光标停在加粗态时粘进来的纯文本不跟着加粗（缺省那条路会用
  `$context.marks()`）。**三个里有两个受影响**——输入框与提示词格都没关掉 StarterKit 的
  bold / italic（不显式传 `false` 就装上），只有技能源码面显式关掉了。结论仍成立：
  取文本不带 marks，所以交出去的字节不受影响。
- `\r\n` 归一成 `\n`：与 ProseMirror 自身一致，但严格说不是"逐字"往返。Windows 上从
  记事本复制一段 CRLF 文本粘进来，交出去的是 LF。
