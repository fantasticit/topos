# 设计：插件自报就绪状态

## 一、清单形状

```json
"declares": {
  "controls": ["example.status", "..."],
  "readiness": { "status": "example.status" }
}
```

- 用对象而不是裸字符串：将来若要加「多久问一次」「哪种运行环境才问」这类选项，不必改字段类型。
- `status` 必须在 `declares.controls` 里——一份登记不能借别家插件的 control 自报。
- 不得出现在 `declares.peerOnlyControls`：宿主经 `plugin.call` 的同一条路调用它，标成仅限插件间
  调用即永远调不通。解析期就拒收（与「来源声明点名的方法不得 peer-only」同一条规矩，方向相反：
  那边由 `parsePeerOnlyControls` 拦，这边由 `parseReadinessDeclaration` 拦）。

## 二、答复形状

```ts
type PluginReadiness = { ready: true } | { ready: false; needsConfig: string };
```

`needsConfig` 是「已启用，但……」的后半句，面向用户（`rules/user-facing-copy.md`：发生了什么 + 下一步），
1–400 字。**长度上限的理由**：卡片上两三行放得下（含一条配置路径）；超长的答复更可能是把排障细节（错误堆栈、命令行输出）
误当成了用户文案。超长、空串、形状不对一律按「认不出」处理，不截断——截断会把一句话切成半句。

（实现：`packages/topos-plugin-contract/src/readiness-declaration.ts`，上限常量 `PLUGIN_READINESS_TEXT_LIMIT`。）

## 三、宿主怎么问

`packages/topos-host/src/plugin-readiness.ts`：

1. 只问 `plugin.list` 判为**启用**的插件——停用的插件不该被唤起，卡片上也本来不提缺口。
2. 走 `callPluginControl`：与界面调 control 完全同一条路（插件状态 active/degraded、方法已声明、
   注册的 control 归属本插件且为本代、在途账本登记、排空时中止）。不另造一条「宿主内部调用」的捷径，
   于是排空、停用、归属这些既有保证自动成立。
3. 有界等待 `PLUGIN_READINESS_TIMEOUT_MS = 3000`：到点即中止那次调用（经 control 上下文的 `signal`），
   本格当作不知道。列表不为一个插件卡住。
4. 所有插件的询问并发进行。

### 「不知道」不写任何东西

超时、抛错、答复认不出时，`needsConfig` 这一格空着——**既不说「就绪」，也不替插件编一句话**。
代价是：一个答得慢的插件在第一次列表时可能看起来「一切正常」，下一次列表（它的探测已经有了结论）
才显示缺口。插件该自己缓存主机事实（文档渲染的状态带 30 秒 TTL + 过期先给旧值），把答复做到毫秒级。

### 与模型槽缺口的合并

两个来源各一句，模型槽在前（卡片上就能补）、插件自报在后，直接拼接（两句各自以句号结尾）。

## 四、消费者

| 插件                            | 自报内容                                                                           | 状态                      |
| ------------------------------- | ---------------------------------------------------------------------------------- | ------------------------- |
| `@topos/plugin-document-render` | 渲染器的四类不可用（未安装、路径无效、版本过低、受限环境起不来）各自那句话         | 本次接入                  |
| `@topos/plugin-mcp`             | 没有任何已启用的服务器（只读用户级配置，不起连接；连不连得上由配置页的连接测试说） | 已接入（`mcp.readiness`） |
| 联网（规划中）                  | 没配搜索服务的密钥                                                                 | 待接（tasks 2.2）         |
| `@topos/plugin-external-agent`  | 本机缺对应的命令行工具                                                             | 待接（tasks 2.3）         |

## 五、否决的形态

- **平台按某个运行贡献字段判「谁申请了什么资源」再问资源本身**（文档渲染的旧做法）：平台得认识资源，
  一个资源一条分支，正是被审计判为越界的那一种。
- **新贡献种类 `readiness`**：要在 registry、激活契约门、在途账本、排空里各加一份，而 control 已经全都有。
- **插件主动推送状态（事件）**：要一份平台侧的状态存储与失效规则；拉模型在列表时问一次就够，
  插件页本来就会在拨动开关、关闭配置页后重新列表。
