# 有界面插件接线审计

本轮以用户「全部都用」为范围，扫描所有包的 `src/**/surface/**/*.tsx`，核对六类适配控件的直接具名 Ant 导入，并检查实时主题包装。以下是源码接线审计，不替代全部业务状态的人工验收。日历实时包装已接回共享 Provider，bootstrap 主题计算保留。

| 有界面包                        | surface TSX 文件 | 六类控件直接 Ant 导入绕过 |
| ------------------------------- | ---------------: | ------------------------: |
| topos-connector-github          |                5 |                         0 |
| topos-plugin-app-theme          |                3 |                         0 |
| topos-plugin-artifact           |                8 |                         0 |
| topos-plugin-assistant-channels |               11 |                         0 |
| topos-plugin-automation         |               15 |                         0 |
| topos-plugin-calendar           |               11 |                         0 |
| topos-plugin-context            |                2 |                         0 |
| topos-plugin-document-render    |                2 |                         0 |
| topos-plugin-external-agent     |               46 |                         0 |
| topos-plugin-mcp                |               13 |                         0 |
| topos-plugin-memory             |                6 |                         0 |
| topos-plugin-skill              |                9 |                         0 |
| topos-plugin-team               |               12 |                         0 |
| topos-plugin-trajectory         |                8 |                         0 |
| topos-plugin-web                |                4 |                         0 |
| topos-plugin-wiki               |                8 |                         0 |

合计 16 包、163 文件，直接具名绕过为 0。原有 29 项插件目录同时包含无独立页面的运行时贡献，不将它们计作待改造页面。

所有已安装标准界面的主题通道仍由现有公开外观契约和共享 tokens／Provider 提供。原画、品牌图标、专业内容与原业务语义保留。真实页面证据及验证边界见 [plugin-validation.md](plugin-validation.md)。
