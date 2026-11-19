# 技能按钮与紧凑开关独立评审

本轮以两张用户新图重新完整评审，旧结论不覆盖新反例。评审者逐一查看原图、事前初稿及六张真实原生截图；只读文件，未操作应用。源提交 `602f6c5d6`。

**disposition: ship**。没有实质 findings。未提供独立 QUALITY BAR 卡或五块方向契约，按用户截图、实施前补充设计与 craft-floor 评审。

## persistence

通过。`design.md` 末节与 `button-fit-draft.png` 先于实现记录测量顺序修正、紧凑开关适配；代码限于该范围与验证夹具。既有产品文档位于 `packages/topos-app/`。

## fidelity

用户第一张反例为角色越界和空底板，第二张为黑白小开关。最终 TYPE、MATERIAL、GROUND 均 match：保留排版层级、真实角色、亮色暖纸及暗色深橄榄，没有新增底板，也没有通过隐藏或裁切角色掩盖问题。

| 原生截图                                           | 判断  | 结论                                     |
| -------------------------------------------------- | ----- | ---------------------------------------- |
| [技能深色](assets/button-fixed-skills-dark.png)    | match | 角色完整位于金色按钮，无越界或卡片遮挡。 |
| [技能浅色](assets/button-fixed-skills-light.png)   | match | 角色位于朱红按钮，中文标签清楚。         |
| [技能半屏](assets/button-fixed-skills-narrow.png)  | match | 无侧栏遮罩，按钮不覆盖卡片。             |
| [插件深色](assets/button-fixed-plugins-dark.png)   | match | 开关为黄铜轨道与主题墨线，保持紧凑。     |
| [插件浅色](assets/button-fixed-plugins-light.png)  | match | 朱红轨道与纸色滑块一致。                 |
| [插件半屏](assets/button-fixed-plugins-narrow.png) | match | 开关、配置与说明分离，无重叠裁切。       |

源码 `ready` 先于 `fit()`，减少动态效果仍停止上游监听；新增开关规则均限定于 illustrated 主题。

## ceiling

本轮要求已达到，未发现需要增加装饰或重做布局的依据。

## material_fixes

无实质 findings。静态图片不单独证明点击次数和禁用行为；这些由主执行者行为验证提供，见 [button-validation.md](button-validation.md)。

## keep

保留正确的静态首帧、减少动态效果、紧凑形态、主题作用域和既有安装与启停语义。该 ship 仅为本轮界面评审，不替代 Sumi runtime 准则评审。
