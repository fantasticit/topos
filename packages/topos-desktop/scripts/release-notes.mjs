import { PRODUCT_NAME } from './product-name.mjs';

const { GH_REPO, TAG } = process.env;
process.stdout.write(`## 变更详情

[查看本次变更](https://github.com/${GH_REPO}/commits/${TAG})

## 安装

- **macOS**：打开 DMG，将「${PRODUCT_NAME}」拖入「应用程序」。安装包使用临时签名，未经 Apple 公证。若首次打开提示「已损坏」，请在终端运行：

  \`xattr -dr com.apple.quarantine "/Applications/${PRODUCT_NAME}.app"\`

- **Windows**：运行安装程序。安装程序未经签名；SmartScreen 提示时，在确认来源后选择「仍要运行」。免安装版请完整解压后运行「${PRODUCT_NAME}.exe」。
- **Linux**：安装 \`webkit2gtk-4.1\`，为 AppImage 添加执行权限后运行。

## 下载校验

下载附件中的 \`SHA256SUMS.txt\`，核对安装包的 SHA-256：

- macOS：\`shasum -a 256 <安装包文件>\`
- Windows PowerShell：\`Get-FileHash -Algorithm SHA256 <安装包文件>\`
- Linux：\`sha256sum -c SHA256SUMS.txt --ignore-missing\`
`);
