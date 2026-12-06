# 通用准则

通用工作方法（先想后写、简单优先、局部编辑、目标驱动等）见 `llm-as-dev.md`。本文件只管效率与桌面端 dev server 构建。

## 效率

- 先读后写。理解问题再写代码。
- 不做冗余的文件读取：除改后复验外，不重复读取未变更的文件。
- 一次性聚焦完成编码，避免「写—删—重写」的反复循环。
- 测试一次，需要时修复，再验证一次。不做无谓的反复迭代。
- 验证按改动风险逐级扩大：先跑直接受影响的用例与包级门禁；只有用户明确要求、仓库门禁明确规定，或局部证据无法覆盖风险时，才跑全仓测试或全仓覆盖率。
- 已确认是当前平台不支持或仓库既有跨平台基线问题的失败，记录证据并如实报告，不在同一任务中反复重跑；除非用户明确要求，不自行追加 WSL、虚拟机或其他平台验证。
- 避免冗余的工具调用，但必要的验证不能省（见 `verification-before-completion` 技能）；不要为凑「调用数」而跳过该跑的校验。

## 桌面端 dev server：改了表外的包必须先 build

`packages/topos-app/vite.config.ts` 与 vitest 共用同一张别名表 `packages/topos-app/vitest.alias.ts`。
**表内的包读 `src`**（`@topos/ui`、`@topos/plugin-contract`、`@topos/plugin-ui-api`、`@topos/core`
及其几个子路径、`@topos/doctor`）；**表外的包（包括各 `@topos/plugin-*`）经 node_modules 解析到
各自的 `dist`**，vite 不读它们的 `src`，也不会因为源码变了而重建。

所以：

- 改 `@topos/app/src` 或表内包的 `src` → 保存即生效；
- 改 `@topos/plugin-*` 等表外包的源码 → **先 `pnpm -F <包名> build`，再 reload**，
  否则屏幕上是旧产物。

**这一条踩过**：智能体页那次改 `@topos/plugin-team`，「代码是对的、用例全绿、屏幕上没变」，
而第一反应是回去查代码。**症状与「改动没生效」完全同形，但原因在构建，不在代码。**

核对办法（比重新读一遍代码快）：

```bash
ls -lT packages/<包>/dist/<某个改过的文件>.js   # 与 src 的时间戳比
```

⚠️ 别用 `grep '中文'` 去产物里找字符串：`tsc` 会把非 ASCII 转成 `\uXXXX`，
搜中文恒为零命中，很容易误判成「没编译进去」。搜 ASCII 部分或搜转义后的形态。
