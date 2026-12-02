const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** 技能头是给运行时读的配置；详情只展示给人读的 Markdown 正文。 */
export function readableSkillBody(body: string): string {
  const stripped = body.replace(FRONTMATTER, '');
  return stripped.trim() === '' ? body : stripped;
}

/** 随附说明只做阅读投影；执行指令、编辑原文和公开契约标识保持原样。 */
export function bundledSkillReadingBody(body: string): string {
  return body
    .replaceAll('Topos 插件', '应用插件')
    .replaceAll('Topos 的 core、host、app、cli 或 desktop', '平台源码')
    .replaceAll('core、host、app、cli 或 desktop', '平台源码')
    .replaceAll('随 Topos 发行', '随应用发行')
    .replaceAll('不 import Topos 包', '不导入平台实现包')
    .replaceAll('不通过 host import 或全局 service locator', '不导入宿主实现或使用全局服务定位器')
    .replaceAll('不在 core、host、app、cli、desktop 添加导入或分支', '不在平台源码添加导入或分支')
    .replaceAll(
      '请用户手动放入 `<TOPOS_HOME>/plugins/<一层目录>/`。',
      '请用户手动放入应用数据目录下的插件目录，每个插件独立占用一层目录。',
    )
    .replaceAll(
      '本地插件根缺省为 `~/.topos/plugins`，也可由 `TOPOS_HOME` 改变。',
      '本地插件保存在应用数据目录下的插件目录中。',
    );
}
