## Why

实测原话：「在工作区随便放个文件，对话内容就展示错乱了」。附图里那一轮助手回答下面挂着上千行同样的文件路径（`package-portable-…/extracted/…/sidecar/node_modules/@topos/plugin-sub…`），模型自己说的话一个字都看不见。

根因是一条完整的放大链，两处都缺闸门：

1. **收录侧**：交付目录（`out/`）**递归全收，不设体量上限**（`plugin-artifact/src/artifact/collect.ts` + `core/src/node/workspace-fs.ts` 的 `walk`）。用户把一个解压出来的整包放进去，一轮结束后里面每一个文件都被读进内存、算摘要、复制进对象库、发一条 `artifact.published`。`topos-host/src/library-rpc.ts` 上已经记着同一形态的实测：一次资料库应答 **32532 行、13.4 MB**，并在注释里点名「那是收录侧的口径问题」——这次修的就是那个口径。
2. **展示侧**：转录窗口只有 400 行（`AppTranscript` 的 `TRANSCRIPT_WINDOW`），产物行与正文行**共用**这个窗口，且一轮的产物列表不设上限。上千条产物行把正文整个挤出屏幕。

两处各自都合理，合起来是这次的事故：一个用户的一次拖放，换来一屏文件名。

## Intent

交付目录被灌满时，运行时**整批不收并说明原因**；无论产物有多少，转录里一轮最多列 10 行，其余收进一行折叠。资料库照旧一条不少。

## Scope

- `@topos/plugin-artifact`：收录侧体量闸门与通知。
- `@topos/app`：转录内产物列表的折叠。
- 不改协议事件形状，不抬 `@topos/core` 主版本，不动资料库页。

## Approach

**闸门问在读字节之前**，判据是 `listFiles` 已经给出的文件数：一万份文件光是读进来算摘要就是事故的一半代价。超过上限**整批不收**——收前 200 份会让「这次交付齐不齐」变成掷骰子，且没人看得出少了哪几份。

**展示侧独立成立**，不依赖闸门：存量工作区里已经躺着几万条记录，光修收录救不了那些会话；而且一轮 200 份合法交付照样撑爆屏幕。

## What Changes

- 新增 `OUTPUT_COLLECT_LIMIT = 200`；`collectOutputDir` 返回 `{ collected, skipped }`。
- 新增留痕码 `topos.artifact.collect-skipped`，与既有的 `collect-failed` **分开**：一个是扫不动，一个是扫得动但里面不是交付清单，用户要做的事不同。
- 转录：一轮的产物列表折叠到 10 行 + 一行「另有 N 份产物 · 在「资料库」中查看」。
- 折叠发生在**窗口截断之前**，否则 400 行窗口仍然被产物行吃满。

## Capabilities

### Modified Capabilities

- `topos-artifacts`：约定输出目录的收录有体量闸门。
- `topos-desktop`：转录内一轮的产物列表有行数上限。

## Impact

- 改 `packages/topos-plugin-artifact`、`packages/topos-app`。
- 非影响：协议事件形状、宿主控制面方法集、资料库页、`artifact_publish` 那条显式发布路径。

## Non-goals

- 不做目录名黑名单（`node_modules` 之类）：`design.md` D1 明写「误收比漏收好纠正」，白/黑名单会把一个不常见格式的成品静默丢掉。
- 不做单文件大小闸门（一份 5GB 的交付物照样会被整个读进内存）——那是另一条独立的账，见「已知口子」。
- 不改资料库页的分页与体量。
