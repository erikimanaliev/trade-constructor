# Готовит картинки контейнера для главной из рендеров cargo.py. Запуск из корня репозитория:
#   python scripts/cargo.py 1800 32 <папка>/box.png --cam=three
#   python scripts/cargo.py 1000 20 <папка>/shadow.png --cam=three --shadow
#   python scripts/cargo_out.py <папка>
import sys
import numpy as np
from PIL import Image

src, dst = sys.argv[1] + '/', 'src/assets/'
box = np.array(Image.open(src + 'box.png').convert('RGBA'))
box[box[..., 3] < 6] = 0
Image.fromarray(box, 'RGBA').resize((1500, 930), Image.LANCZOS).save(dst + 'cargo.webp', quality=82, method=6)

# Тень растворяется к краям картинки, чтобы не было видно её границы
s = np.array(Image.open(src + 'shadow.png').getchannel('A')).astype(float)
h, w = s.shape
y, x = np.mgrid[0:h, 0:w]
t = np.clip(np.minimum.reduce([x / (w * 0.16), (w - 1 - x) / (w * 0.16), y / (h * 0.2), (h - 1 - y) / (h * 0.14)]), 0, 1)
out = np.zeros((h, w, 4), np.uint8)
out[..., :3] = (30, 32, 46)
out[..., 3] = s * t * t * (3 - 2 * t) * 0.5
Image.fromarray(out, 'RGBA').resize((750, 465), Image.LANCZOS).save(dst + 'cargo-shadow.webp', quality=60, method=6)
