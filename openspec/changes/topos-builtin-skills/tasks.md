> 状态：未落地。TDD：每条先红后绿。测行为不测文案 / CSS 颜色。不要 commit，除非用户另行要求。
>
> `PluginPane` 的 `Puzzle` 是插件图标，不是技能脸，不要改。

## 1. `assetMetaOf`（protocol）

- [ ] 1.1 Red：markdown 同行键抠得出 description / icon / tone；JSON 专家另含 label；`description: >` 抠不成描述；非法 icon / 未知 tone 当没写；无 frontmatter 得到空对象（`test/protocol/asset-meta.test.ts`）
- [ ] 1.2 Green：`packages/topos-core/src/protocol/asset-meta.ts`（`ASSET_TONES`、`ASSET_ICON_KEY`、`assetMetaOf`）；`protocol/index.ts` 转出
- [ ] 1.3 Green：`describeAsset` 改为委托 `assetMetaOf(body).description`；`catalog.ts` 不得另留一套 regex
- [ ] 1.4 既有 `catalog-wiring` 仍绿（单行 description 行为不变）

## 2. 专家 parse 显示字段

- [ ] 2.1 Red：可选 label / icon / tone 读得出；`icon: Telescope` → `expert-invalid`；`tone: neon` → `expert-unknown-capability`（`test/expert/parse.test.ts`）
- [ ] 2.2 Green：`ExpertConfig` 增可选三字段；`parse.ts` 用 `ASSET_TONES` / `ASSET_ICON_KEY`。`ResolvedExpert` 不加显示字段

## 3. 删 11 个技能，夹具改名

先改测试再删目录，避免一删整片红分不清。

- [ ] 3.1 夹具 / 断言里的已删名字改成 `research`：`catalog-wiring`、`user-assets`、host `asset-list-layers`、app `asset-descriptions`、gallery `fixtures`、`tools/lint-scope.test.ts`；`skill-dir.test.ts` 自造目录名 `recon` 一并改
- [ ] 3.2 删除 `packages/topos-core/assets/skills/` 下：`tmux`、`test-driven`、`skill-vetting`、`skill-authoring`、`recon`、`handoff`、`diagnosis`、`reviewing`、`fact-check`、`drafting`、`decomposition`
- [ ] 3.3 受影响用例绿。团章先不动（幽灵 skills 断言在下一节才加）

## 4. 三个内置团队

- [ ] 4.1 Red：团章 `skills` 里每个名字都在 `createBuiltinSkills().list()` 里（`builtin-assets.test.ts`）
- [ ] 4.2 Green：`research-brief` → `skills: research, plain-writing`；`review-board` / `bug-hunt` 去掉 `skills` 键。正文若点名已删技能，改成专家名或删那句。三个团队都还在

## 5. 留下的资产写入身份字段

- [ ] 5.1 Red：每个内置技能有合法 icon 与 tone；每个内置专家 parse 得出非空 label / icon / tone（此时还没有 ppt-master，闭集五名的断言放到第 6 节）
- [ ] 5.2 Green：四份技能 frontmatter 按 design D7 写入；fireworks `description` 压成单行，且 `assetMetaOf` 抠得出非空描述
- [ ] 5.3 Green：八份专家 JSON 把现有 `EXPERTS` 表搬进去（researcher/telescope/cyan 等）

## 6. 预制 ppt-master + 跳闸豁免 + 闭集

- [ ] 6.1 Red：`list()` 排序后恰好 `fireworks-tech-graph` / `grill-me` / `plain-writing` / `ppt-master` / `research`；`load('ppt-master')` 非空；`dirOf` 指向带 `scripts/` 的目录
- [ ] 6.2 Red：领域词抽出纯函数测三态——ppt-master 里 ppt 词放行、同目录 `nslide` 仍中、`research/SKILL.md` 里 `pptx` 中。walk 真实 `assets/` 用相对 posix 路径。词表本身不删
- [ ] 6.3 Green：从 https://github.com/hugohe3/ppt-master 目录副本到 `assets/skills/ppt-master/`（收/不收见 design）。SKILL.md 加 `SKILL_ROOT` 段、单行 description、`icon: presentation` / `tone: rose`。不动路线表
- [ ] 6.4 Green：cwd=技能根跑 `python3 scripts/attribution_guard.py` 退出码 0（本机有 python3 时 vitest 也断言；过不了就少裁，禁止删这行检查）。`nslide` 不得出现在该目录
- [ ] 6.5 变异：在 `research/SKILL.md` 临时写入 `pptx` → 领域词用例红；逐字节还原

## 7. host 清单带出 meta

- [ ] 7.1 Red：`skill.list` 的 `ppt-master` 带 `icon: presentation` 与 `tone`；无 frontmatter 的手写技能只有 `{ name }`；`expert.list` 的 `researcher` 带 label / icon / tone（`asset-list-layers.test.ts`）
- [ ] 7.2 Green：`describedList` 改用 `assetMetaOf`；`ListedAsset` 增可选字段

## 8. app 管道（先不删 `EXPERTS`）

- [ ] 8.1 Red：`asAssets` 认新字段也认纯字符串数组；`assetIdentityOf` 缺 icon 时技能 `puzzle`、专家 `bot`；未知 icon 键回落到类别兜底，不把 undefined 丢给 `AgentIcon`
- [ ] 8.2 Green：`ListedAsset` / `LaunchpadAsset` 增字段；`asAssets` / `launchpadAssetOf` 抄过去
- [ ] 8.3 Green：`assetIdentityOf`；`AGENT_TONES` re-export `ASSET_TONES`；`AgentIcon` 加 `presentation`，`ICONS[key]` 回落 Puzzle

## 9. 拆 `EXPERTS` 并接线（Wire，没做完前面全白写）

- [ ] 9.1 Red：身份机检从 `assets/experts/*.json` 读，icon 两两不同；无清单时 `expertIdentityOf('researcher')` 只做兜底（label=名字、icon=bot），不编中文名
- [ ] 9.2 Green：删 `EXPERTS`。`expertFaceOf(name, listed)`；`processIdentityOf` / `memberIdentityOf` 可选 catalog
- [ ] 9.3 Green：`SkillPicker` / `SlashPicker`（`SlashPick` 带上 icon/tone/label）/ `AssetCatalog`（技能卡走 `AgentIcon`，禁止 import `Puzzle`）/ `AssetPreview`（`assetMetaOf` + `assetIdentityOf`）
- [ ] 9.4 Green：`TeamBoard` 接收 listed；`ProcessCard` ← `AppTranscript` ← `App` 把 `live.experts` 穿下来。gallery 夹具补字段
- [ ] 9.5 `member-card` / `team-board-members` 等改成传入 listed 才期望望远镜/调研员

## 10. 收口

```bash
pnpm --filter @topos/core exec vitest run \
  test/protocol/asset-meta.test.ts \
  test/expert/parse.test.ts \
  test/composition/builtin-assets.test.ts \
  test/composition/catalog-wiring.test.ts \
  test/composition/user-assets.test.ts

pnpm --filter @topos/host exec vitest run test/asset-list-layers.test.ts

pnpm --filter @topos/app exec vitest run \
  test/agent-identity.test.ts \
  test/asset-descriptions.test.tsx \
  test/member-card.test.tsx \
  test/team-board-members.test.tsx
```

host 的 filter 名以该包 `package.json` 的 `name` 为准。attribution_guard 与 6.4 是同一扇门。

## 已知口子

- 技能 frontmatter 仍不拒未知键（与今天一致，本 change 明确不做）。
- 用户目录里与已删内置同名的技能不清（覆盖规则，不是口子）。
- ppt-master 的 Python 依赖不进 npm；缺了由模型按正文说缺。
