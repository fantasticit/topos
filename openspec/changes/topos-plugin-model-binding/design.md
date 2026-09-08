# 设计

## 一、推翻一条既有裁决：「复用同一份 0600 文档」到底裁的是什么

`model-profiles.ts` 的 `visionId` 上写着这一句，`imageGenId` 上又抄了一遍：

> 与 `currentId` 并列而不是另起一份配置：视觉模型也是一个端点加一份密钥，复用同一套
> 存储（同一份 0600 文档）才不会出现"密钥存在哪"的第二个真相——那正是 `models.json`
> 被删掉的理由。

**这条裁决把两个问题合成了一个答案，而只有其中一个成立。**

- **问题甲：端点与密钥存哪。** 答案「同一份 0600 文档」**继续成立，本轮一个字节都不动**。
  `profiles` 与 `secrets` 仍然是这台机器上「有哪些端点、每个端点的密钥是什么」的唯一真相，
  命令行与桌面端仍然读同一份。`models.json` 那次事故（第二份文件、第二个真相、
  外部消费者拿到一份空文档）在本轮不会重演，因为**本轮没有新建任何存放凭据的地方**。
- **问题乙：「哪一块能力用哪个档案」这条指派存哪、叫什么名字。** 原答案是「core 的
  `ModelProfileDoc` 上两个具名字段」。**这一半推翻。**

推翻它的理由不是甲那条错了，是**乙从来就不是密钥**。`visionId` 是一个**指向 `profiles`
的引用**——把它从「`ModelProfileDoc` 上一个叫 `visionId` 的字段」改成「`bindings` 表里一个
叫 `topos.image-understanding` 的条目」，密钥没有搬家，端点没有搬家，文件没有多一个，
0600 没有变。搬走的只有**这条指派归谁命名**：从 core 归到声明它的那个包。

判据很具体：**这次改动之后，`grep -c 'vision' packages/topos-core/src/composition/model-profiles.ts`
必须是 0，而 `config.json` 里密钥的落点与改动前逐字节相同。** 两条同时成立，才说明
推翻的是乙、留下的是甲。

### 那为什么不给插件一份自己的配置文件

因为那才会真的触发甲那条裁决。一个「插件自带端点 + 自带密钥」的方案，代价是：

1. 密钥有了第二个落点，`DocStore` 的 0600 保证要在每个插件里重新兑现一次；
2. 用户为同一个 OpenAI 端点填两遍密钥，两遍会不同步；
3. 删一个模型档案时，悬空引用散在 N 份文件里——`removeModelProfile` 今天靠**同一个对象上
   显式重建**来清指针（那段注释写着漏一行的后果），跨文件就变成一次分布式事务。

**「插件自己配置模型」要的是「用户在插件那儿配、core 不认识这个插件」，不是「插件自己开一个
密钥库」。** 本设计给的是前者。

## 二、绑定表长什么样

```ts
interface ModelProfileDoc {
  readonly currentId: string | null;
  /** 能力块 / 插件各自指派了哪个档案。**键由声明它的那一方拥有，core 一个都不解释。** */
  readonly bindings: Readonly<Record<string, string>>;
  readonly profiles: readonly ModelProfile[];
  readonly secrets: Readonly<Record<string, string>>;
}
```

- `selectModelBinding(doc, key, profileId | null)` —— `null` 是取消指派，永远成立；
  指向一个不存在的档案返回 `null`（与 `selectModelProfile` 同规矩，宿主翻错误）。
- `boundModelProfile(doc, key)` —— 取档案与密钥，三种「没有」（没指派 / 档案没了 /
  没配密钥）一律 `undefined`。这三条判定是**从 `credentialsOf` 原地保留下来的**，
  一个字都没放松。
- `removeModelProfile` 清掉所有指向它的绑定。从前那里是**两行显式赋值**（注释写着
  「加字段忘了列一行，删任何一个无关档案都会把它顺手抹掉」）——现在是一次 filter，
  于是**再加一块能力不需要在这里改任何东西**，那条坑随字段一起消失。

### 键的形态

`topos.image-understanding` / `topos.image-generation`——与各自包的**扩展命名空间、
配置键同一个串**，沿用 `plugin-vision` 的 `VISION_NAMESPACE` 立下的规矩（一块能力
只有一个运行时名字）。一个插件要两个模型时用 `<ns>:<slot>`，机制上不需要改任何东西。

## 三、界面在哪配：插件页的能力卡片

**能力块声明自己要哪几个模型，声明写在插件包里：**

```ts
// @topos/plugin-image-understanding
export const IMAGE_UNDERSTANDING_MODEL_SLOT: ModelBindingSlot = {
  key: IMAGE_UNDERSTANDING_CONFIG_KEY,
  label: '图像理解模型',
  hint: '被查看的图片会发送到这个模型档案配置的端点。',
};
```

宿主的 `CAPABILITY_BLOCKS` 只是**引**它（`models: [IMAGE_UNDERSTANDING_MODEL_SLOT]`），
不抄字面量——抄的后果是整块能力安静地不装，那是本仓能力块历史上真实发生过的事故形态。

`capability.list` 每一行带 `models: [{ key, label, hint, profileId }]`；
`capability.set-model { id, key, profileId? }` 写一格。界面入口仍在能力卡片上，具体选择器
由 [插件卡片 UX](../topos-plugin-card-ux/design.md) 收进统一配置弹窗；候选就是
`model.list` 那份档案清单（**不带密钥**，与今天一样）。

**「设置 → 模型」那两个图标撤掉**，档案卡上那两个徽章跟着撤。理由是用户的原话
（「配置和插件在一块」），也是那两个图标本身的问题：它们把一个**指派**画成了档案的属性，
于是「这个档案是不是视觉模型」看起来像档案的一个字段，而它其实是某一块能力的选择。

### `needsConfig` 拆成两句，各说各的

- 图像理解：`尚未指定图像理解模型。请在本页此卡片中选择一个模型档案；若列表为空，请先在「设置 → 模型」中添加。`
- 图像生成：同构。

两句都满足「发生了什么 / 为什么 / 下一步在界面上真实存在的哪个位置」。它们**不再由手写字符串
拼出**：`capabilityStatesOf` 按「这一块声明了模型槽、而槽没绑」生成，于是新增一块能力时
这句话自动就有了。

## 四、旧配置：读时归一，不迁移、不双读、不报错

三条路各自的代价：

| 路               | 代价                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 一次性迁移       | 要一个**迁移时机**。这份文档被两个宿主读、被用户手改、启动路径上还要能容忍损坏（`quarantine`）。「什么时候迁」这个问题没有一个两端都对的答案，而迁移只跑一次——跑错那次没有第二次机会。 |
| 两处都读一段时间 | 每一个消费者都要记得读两处。今天读它的地方不止一处，将来更多。**这是「第二个真相」的标准形态**，而这次改动的全部目的正是消灭它。                                                       |
| 报一句让用户重配 | 用户已经配好的东西，被一次我们自己的重构弄没了，然后我们让他再配一遍。不接受。                                                                                                         |

**选：在读盘归一那一步折进去。** 落点是 `system-config.ts` 的 `modelsOf`——**全仓唯一一处
把 JSON 变成 `ModelProfileDoc` 的地方**，两个宿主都从这里过。于是：

- 消费者一个都不需要知道有过旧字段（**没有第二处读法**）；
- 幂等（折完 `visionId` 就不在结果里了，再折一次没有输入）；
- 不需要迁移时机（读到即已归一），下一次任何写入顺手落盘；
- 已有绑定优先：`bindings` 里已经有那个键时**不覆盖**——否则用户在新界面上改过的选择，
  会被一份没清干净的旧字段每次读盘时改回去。

代价如实说：**core 里因此留着两个旧字段名与两个插件的键串**（`LEGACY_MODEL_BINDINGS`）。
这是一张**单向的、可删除的**迁移表，不是接线。它有两道守卫：

1. 宿主侧一条用例断言那两个键与两个插件包导出的槽键**逐字相同**——漂了的话迁移会写进一个
   没人读的键，现象正是「旧配置静默失效」；
2. 表本身带着删除条件（一个大版本之后）。

## 五、通用到什么程度，以及后面怎么接

**已经通用的**：绑定表的键空间是任意字符串；`capabilityStatesOf`、`capability.set-model`、
界面配置弹窗，三处都不认识「图像」这两个字，它们只认识「这一块声明了几个模型槽」。
再来一块要模型的能力（语音转写、重排序、嵌入），**代码只需要多一个 `ModelBindingSlot`
声明和把它挂进能力块表**——core、RPC、界面一行都不用改。

**本轮刻意没做**：内核级插件（`<home>/plugins/` 那条运行时授信的路）声明模型需求。
它不是接线量的问题，是一次授权设计——一个还没被授信的第三方插件，能不能看到用户有哪些
模型档案、能不能指定用哪个、指定之后谁为那次外发付钱。这些问题与「能力块拨一下」不是同一档
（`capability-commands.ts` 开篇那张表列着两者的五处不同）。接的时候路是现成的：
`PluginManifest` 加一个 `models: ModelBindingSlot[]`，`plugin.kernel.list` 带上绑定，
写入复用同一个 `selectModelBinding`——**绑定表那一侧一个字都不用改**，这正是本轮把键空间
做成任意字符串的目的。

## 六、拆包之后「某一半静默消失」怎么防

拆包最危险的形态不是编译不过，是**其中一半安静地没装上**：模型手里少一件工具，
界面上一切正常，一处都不报错。三道守卫：

1. **打包**：`sidecar-bundle.test.ts` 那条断言拆成两条——两个包各自「`dist` 在、
   `prompts/` 不在」。少铺一个包的现象就是那一半工具消失。
2. **装配**：两个宿主各有一条用例，断言「给了这一半的配置就有这一件工具、另一件不在」。
3. **能力块**：`capability-blocks.test.ts` 的块清单里必须同时有这两个 id。

## 七、被删掉的东西（Wire 阶段的退役清单）

| 删                                                                                    | 因为                                            |
| ------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `packages/topos-plugin-vision/`（整包）                                               | 拆成两个包                                      |
| `ModelProfileDoc.visionId` / `.imageGenId`                                            | 换成 `bindings`（旧字段只有迁移表认识）         |
| `selectVisionModel` / `selectImageGenModel` / `visionProfileOf` / `imageGenProfileOf` | 换成 `selectModelBinding` / `boundModelProfile` |
| `composition/vision-port.ts` 的 `visionPortOf`                                        | 换成两个按绑定键取的构造函数                    |
| `topos-host/src/vision.ts`（整文件）                                                  | 那四个 RPC 一起走                               |
| RPC `model.vision` / `model.set-vision` / `model.image-gen` / `model.set-image-gen`   | 换成 `capability.set-model`                     |
| `topos-app/src/vision-commands.ts`（整文件）                                          | 同上                                            |
| `LiveState.visionId` / `.imageGenId`、`ModelCenter` 的两个 `PointerAction` 与两个徽章 | 配置搬到插件页                                  |
