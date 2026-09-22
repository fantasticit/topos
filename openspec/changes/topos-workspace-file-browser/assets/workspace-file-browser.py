from PIL import Image, ImageDraw, ImageFont

out = Image.new('RGB', (1200, 760), '#eeeeef')
d = ImageDraw.Draw(out)
font = '/System/Library/Fonts/Hiragino Sans GB.ttc'
f = ImageFont.truetype(font, 20)
small = ImageFont.truetype(font, 15)
bold = ImageFont.truetype(font, 24)
d.rounded_rectangle((30, 18, 1170, 744), radius=20, fill='#ffffff')
d.text((58, 38), '工作区 / 项目对话', font=small, fill='#60646c')
d.rounded_rectangle((486, 30, 714, 76), radius=12, fill='#f1f2f4')
d.text((509, 40), '▣  浏览工作区文件', font=f, fill='#24262b')
d.rounded_rectangle((126, 94, 1074, 700), radius=18, fill='#ffffff', outline='#d9dbe0', width=2)
d.text((158, 119), '工作区文件', font=bold, fill='#23252b')
d.text((1033, 124), '×', font=bold, fill='#62666e')
d.line((126, 172, 1074, 172), fill='#d9dbe0', width=2)
d.line((466, 172, 466, 700), fill='#d9dbe0', width=2)
d.text((153, 196), '⌄  项目根目录', font=f, fill='#25272b')
rows = [('⌄  src', 236), ('›  assets', 275), ('›  components', 314), ('   App.tsx', 353), ('›  docs', 392), ('   .editorconfig', 431), ('   README.md', 470)]
for label, y in rows:
    if label.strip() == 'App.tsx':
        d.rounded_rectangle((140, y-5, 448, y+33), radius=8, fill='#e8f0ff')
    d.text((174, y), label, font=f, fill='#272a30' if label.strip() == 'App.tsx' else '#5e636b')
d.text((494, 196), 'App.tsx', font=f, fill='#22252a')
d.line((466, 234, 1074, 234), fill='#e4e5e8', width=2)
code = ['import { createRoot } from "react-dom/client";', '', 'function App() {', '  return <main>工作区</main>;', '}', '', 'createRoot(document.getElementById("root")!).render(', '  <App />', ');']
mono = ImageFont.truetype('/System/Library/Fonts/Menlo.ttc', 17)
for index, line in enumerate(code):
    y = 259 + index * 35
    d.text((495, y), str(index + 1).rjust(2), font=mono, fill='#a1a4ab')
    d.text((547, y), line, font=mono, fill='#24262b')
d.text((155, 656), '按需展开 · 显示隐藏文件 · 大目录继续加载', font=small, fill='#777b83')
out.save('openspec/changes/topos-workspace-file-browser/assets/workspace-file-browser.png')
