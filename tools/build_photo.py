"""Cut NASA's satellite photo of the Earth into a base map and sharper tiles that load when someone zooms in.

Input:  <panels>  folder with the eight 21600 x 21600 panels (A1 B1 C1 D1 A2 B2 C2 D2 .jpg) of
                  "Blue Marble Next Generation with Topography and Bathymetry", July 2004, NASA Earth Observatory (public domain)
                  https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/
Usage: python tools/build_photo.py <panels> <output dir>
Needs: numpy pillow scipy

Writes base.webp (8192 wide), base-small.webp (4096 wide), <level>/<column>-<row>.webp and tiles.json.
Level 1 is the whole Earth at 16384 pixels wide, level 2 at 32768. A tile is left out where it would add nothing to the base map, as in open sea.
"""
import json, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
TILE, LEVELS, QUALITY = 1024, {1: 4096, 2: 8192}, {1: 66, 2: 58}  # pixels across one panel at each level


def lift(im):
    """The photo is made for paper and looks dark on a screen. This raises the middle tones and keeps black and white."""
    curve = [round(255 * (i / 255) ** .8) for i in range(256)]
    return im.point(curve * 3)


def panel(job):
    folder, out, name = job
    col, row = "ABCD".index(name[0]), int(name[1]) - 1
    im = Image.open(folder / f"{name}.jpg").convert("RGB")
    base = lift(im.resize((2048, 2048), Image.LANCZOS)); kept = {1: [], 2: []}; size = 0
    for level, wide in LEVELS.items():
        full = lift(im.resize((wide, wide), Image.LANCZOS)); n = wide // TILE
        rough = np.asarray(base.resize((wide, wide), Image.BICUBIC), "i2"); fine = np.asarray(full, "i2")
        for y in range(n):
            for x in range(n):
                box = np.s_[y * TILE:(y + 1) * TILE, x * TILE:(x + 1) * TILE]
                if np.percentile(np.abs(fine[box][::2, ::2] - rough[box][::2, ::2]).max(-1), 99) < 9: continue
                cx, cy = col * n + x, row * n + y; f = out / str(level) / f"{cx}-{cy}.webp"
                full.crop((x * TILE, y * TILE, (x + 1) * TILE, (y + 1) * TILE)).save(f, quality=QUALITY[level], method=5)
                kept[level].append([cx, cy]); size += f.stat().st_size
    return col, row, base, kept, size


def main():
    folder, out = Path(sys.argv[1]), Path(sys.argv[2])
    names = sys.argv[3].split(",") if len(sys.argv) > 3 else [c + r for r in "12" for c in "ABCD"]
    for level in LEVELS: (out / str(level)).mkdir(parents=True, exist_ok=True)
    world, kept, size = Image.new("RGB", (8192, 4096)), {1: [], 2: []}, 0
    with ProcessPoolExecutor(3) as pool:
        for col, row, base, k, s in pool.map(panel, [(folder, out, n) for n in names]):
            world.paste(base, (col * 2048, row * 2048)); size += s
            for level in LEVELS: kept[level] += k[level]
    world.save(out / "base.webp", quality=74, method=6)
    world.resize((4096, 2048), Image.LANCZOS).save(out / "base-small.webp", quality=76, method=6)
    (out / "tiles.json").write_text(json.dumps({"tile": TILE, "levels": {str(l): {"wide": LEVELS[l] * 4, "tiles": sorted(kept[l])} for l in LEVELS}}, separators=(",", ":")))
    print({l: len(k) for l, k in kept.items()}, "tiles,", round(size / 1e6, 1), "MB; base", [round((out / n).stat().st_size / 1e6, 2) for n in ("base.webp", "base-small.webp")], "MB")


if __name__ == "__main__":
    main()
