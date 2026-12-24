# Готовит картинки контейнера для главной из рендеров cargo.py. Запуск из корня репозитория:
#   python scripts/cargo.py <ширина> <сэмплы> <папка>/door.png --cam=door
#   python scripts/cargo.py <ширина> <сэмплы> <папка>/door-s.png --cam=door --shadow
#   python scripts/cargo_out.py <папка>
# Чистит края, сжимает в webp и печатает границы контейнера внутри картинки: их надо вписать
# в .cargo (src/styles/poster.css) как --x0, --x1, --y0, --y1.
import sys
import numpy as np
from PIL import Image

src, dst = sys.argv[1] + '/', 'src/assets/'
box = np.array(Image.open(src + 'door.png').convert('RGBA'))
a = box[..., 3]
h, w = a.shape
cols = np.where((a > 200).sum(0) > h * 0.05)[0]
box[:, : max(0, cols.min() - 6), 3] = 0
box[:, cols.max() + 6 :, 3] = 0
Image.fromarray(box, 'RGBA').resize((1200, int(1200 * 0.62)), Image.LANCZOS).save(dst + 'cargo.webp', quality=80, method=6)

rows = np.where((a > 200).sum(1) > w * 0.05)[0]
y0, y1 = rows.min(), rows.max() + 1
base = np.where(a[y1 - int(h * 0.02)] > 200)[0]
print(f'--x0: {base.min() / w:.4f}; --x1: {(base.max() + 1) / w:.4f}; --y0: {y0 / h:.4f}; --y1: {y1 / h:.4f};')

# Тень растворяется к краям картинки, чтобы не было видно её границы
s = np.array(Image.open(src + 'door-s.png').getchannel('A')).astype(float)
sh, sw = s.shape
y, x = np.mgrid[0:sh, 0:sw]
t = np.clip(np.minimum.reduce([x / (sw * 0.16), (sw - 1 - x) / (sw * 0.16), y / (sh * 0.2), (sh - 1 - y) / (sh * 0.14)]), 0, 1)
out = np.zeros((sh, sw, 4), np.uint8)
out[..., :3] = (30, 32, 46)
out[..., 3] = s * t * t * (3 - 2 * t) * 0.6
Image.fromarray(out, 'RGBA').save(dst + 'cargo-shadow.webp', quality=60, method=6)
