# Windows 技能压缩包安装权限失败：调查中

2026-11-05；尚无根因结论，不是修复完成记录。独占分支codex/fix-windows-skill-archive，基线origin/main 6afe897bc。

用户报告：Windows从下载目录选择压缩包安装，错误大致为operation is not permitted，并提及cp。当前缺完整错误行、源/目标路径、小搭版本及压缩包格式。已请求再次复现并复制错误行，不据模糊描述改变权限。

当前源码链路：SkillInstaller通过HTML文件选择器获得File；createSkillSurfaceService.installArchive读取Blob分块，向skill.archive-upload上传字节。后台把字节存入独立临时目录，extractToTemp解包，swapIntoPlace再用fs.cp递归复制到用户技能目录内部的中转目录，全部复制后才删除旧版本并rename。用户目录由平台layout提供，不落在安装程序目录。

因此，按当前源码不能把“源压缩包在下载目录”直接判成sidecar没有下载目录访问权限；后台不会收到原下载路径。若完整错误确认为cp/copyfile/symlink，需区分复制对象类型、源读取与目标写入。旧发行版本的实际链路还需版本信息核实。

未修改生产代码、未扩大文件系统访问权限、未要求管理员启动、未移动用户文件；没有Windows实机复现证据。等完整错误后先构造能区分根因的失败用例，再修。
