# 插件自己的模型：拆掉「视觉」，把模型指派从主模型配置里搬走

## Why

### 一、「视觉」是一个装了两件不同东西的盒子

`@topos/plugin-vision` 里装着 `image_describe` 与 `image_generate`。这两件事**能不能、
哪个模型、哪个端点，三样都不同**——这句话不是新结论，它逐字写在 `ModelProfileDoc.imageGenId`
的注释上：

> Claude 全系不生图；GPT-4o 看得了图，生图要 `gpt-image-1`，那是另一个模型、另一个端点
> （`POST /images/generations`）；只有 Gemini flash-image 那类能在 chat 里直接出图。

仓里已经**按这个结论建了四套并列的东西**：两格模型指针（`visionId` / `imageGenId`）、
两个端点实现（`vision-port.ts` / `image-gen-port.ts`）、两个 RPC 方法对、界面上两个图标。
唯独包与能力块还是一格。于是插件页上只有一行「图像理解与生成」，它的 `needsConfig`
必须写成「尚未指定视觉**或**生图模型」——**一个只配了看图的用户，看到的是一行写着
「已启用」的能力，而 `image_generate` 不在模型手里，界面上没有任何一处说得出为什么**。

一格表达不了两件事，这是拆包的全部理由。

### 二、插件要用的模型，配置不在插件那儿

`ModelProfileDoc` 上有两个字段叫 `visionId` 与 `imageGenId`。它们是**主模型配置的一部分**，
而主模型配置是 core 的东西。后果有两层：

1. **core 认识「视觉」这个概念。** 一个领域无关的运行时，它的模型档案结构里写着某个
   插件的名字。第三方插件想要一个自己的模型，唯一的路是去改 core——那不是插件。
2. **用户在两个地方找同一件事。** 能力的开关在「插件」页，能力用哪个模型在「设置 → 模型」。
   用户报过的现象正是这个的近亲：他在插件页上找不到生图。

## What

### 一、`@topos/plugin-vision` → 两个包

| 新包                                | 工具             | 能力块 id             | 命名空间 / 配置键           |
| ----------------------------------- | ---------------- | --------------------- | --------------------------- |
| `@topos/plugin-image-understanding` | `image_describe` | `image-understanding` | `topos.image-understanding` |
| `@topos/plugin-image-generation`    | `image_generate` | `image-generation`    | `topos.image-generation`    |

两个包**都不贡献任何提示词节**，`no-prompt-section.test.ts` 跟着拆成两份（判据不变：
那些句子逐字都在工具描述里，而系统提示词与工具描述每一轮都发）。

### 二、通用机制：能力块声明自己要哪个模型，绑定住在一张通用表里

- `ModelProfileDoc` 的 `visionId` / `imageGenId` **两格删除**，换成一张
  `bindings: Record<string, string>`——**键由声明它的那一方拥有**，core 一个都不解释。
- 能力块可以声明 `models: readonly ModelBindingSlot[]`（`{ key, label, hint }`），
  **声明写在插件包里**，宿主的能力块表只是引它。
- `capability.list` 的每一行带上 `models: [{ key, label, hint, profileId }]`；
  新增 `capability.set-model` 写一格绑定。
- 界面：**「插件」页那张能力卡片上直接选模型**。「设置 → 模型」那两个图标撤掉。

### 三、旧配置一次都不许静默失效

`visionId` / `imageGenId` 在**读盘归一那一步**折进 `bindings`（`system-config.ts` 的
`modelsOf`，全仓唯一一处解析模型档案的地方），幂等、无迁移时机、下一次任何写入即落盘。

## 非目标（本轮刻意不做）

- **第三方内核级插件声明模型需求**。机制已经是通用的（键空间是任意字符串、RPC 与界面
  都不认识「图像」这个词），但把声明接到 `plugin/manifest.ts` 那条路上是另一件事——
  它要回答「一个还没被授信的插件能不能看到用户有哪些模型档案」，那是一次授权设计。
  本轮收窄到能力块这一档，后续怎么接见 `design.md` 第五节。
- **端点与密钥的存储位置不动。** 它们仍然在同一份 0600 文档里的 `profiles` / `secrets`。
  为什么这不算「没搬走」，见 `design.md` 第一节。
