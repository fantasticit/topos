# 内置圆头像资源

源：`packages/topos-app/src/assets/meyli/meyli-app-icon-128.png`，沿用已确认品牌图，不重新绘制。

导出：`sips --cropToHeightWidth 78 78 <源> --out packages/topos-plugin-companions/assets/meyli-face.png`。

中央 78×78 不含原资产的透明外边及浅色装饰框；24 CSS px 在 DPR 3 时所需的 72 像素仍由原始像素覆盖，不以放大导出虚增分辨率。实际圆裁切只在 IdentityAvatar；自定义图片不再全局放大。浏览器透明像素及几何验证不等同 WebKit 最终抗锯齿验收。
