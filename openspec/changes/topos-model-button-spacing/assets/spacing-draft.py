from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

image = Image.new('RGB', (960, 340), '#171717')
draw = ImageDraw.Draw(image)
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 24)
small = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 19)
for y, label, width in [(55, 'Before: stretched model control', 348), (200, 'S01: content width + 8px padding', 228)]:
    draw.text((24, y - 38), label, font=small, fill='#dddddd')
    draw.rounded_rectangle((24, y, 890, y + 72), radius=24, fill='#303030')
    right = 806
    left = right - 16 - width
    draw.rounded_rectangle((left, y + 12, right - 16, y + 60), radius=24, fill='#3a3a3a')
    draw.text((left + (width - 196) / 2, y + 22), 'GPT-6.2-Sol  v', font=font, fill='#dddddd')
    draw.ellipse((right, y + 24, right + 24, y + 48), outline='#888888', width=3)
image.save(Path(__file__).with_name('spacing-draft.png'))
