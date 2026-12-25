"""Build the ancient landscapes: one coloured relief map every 5 million years, and the plates that carry them.

Inputs:
  <dem>       Scotese & Wright 2018 PaleoDEMs, 6 arc-minute NetCDF files (CC BY 4.0)   https://zenodo.org/records/5460860
  <plates>    folder with Scotese_Wright_PlateModel_2023.rot and
              Scotese_Wright_PresentDay_ContinentalPolygons.gpml                       https://zenodo.org/records/24455118
              This is the PALEOMAP plate model, published under CC BY 4.0 at           https://zenodo.org/records/10596610
              (compared: rotations are the same, shapes are the same but for one tiny difference, a few plate numbers differ)
  <etopo>     ETOPO 2022 60 arc-second surface GeoTIFF, NOAA (free for any use)         https://doi.org/10.25921/fd45-gt74
  <ice>       ne_50m_glaciated_areas.geojson, Natural Earth (public domain)
  <coast>     ne_50m_coastline.geojson, Natural Earth (public domain)

Usage: python tools/build_landscapes.py <dem> <plates> <etopo> <ice> <coast> <output dir>
Needs: pygplates numpy scipy shapely pillow netCDF4
Colours show height above or below the sea. They do not show plants, deserts or ice.
"""
import itertools, json, re, struct, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import netCDF4
import numpy as np
import pygplates
import shapely
from PIL import Image, ImageDraw
from scipy import ndimage
from shared import quaternions, save as save_json, triangulate

Image.MAX_IMAGE_PIXELS = None
STOPS = [(-3200, "#0f4c5f"), (-1500, "#14586b"), (-250, "#2f8393"), (-40, "#5fb0b6"), (-1, "#86c9c6"), (0, "#8fa86a"), (250, "#a9b777"), (700, "#cbbf85"),
         (1500, "#c59b62"), (2600, "#a87148"), (3800, "#8f5f4c"), (4800, "#d9cfc8"), (6000, "#ffffff")]
XS = [s[0] for s in STOPS]; RGB = np.array([[int(s[1][i:i + 2], 16) for i in (1, 3, 5)] for s in STOPS], float)


def paint(z, degrees):
    """Height colours with light from the north-west. z has north at the top."""
    h, w = z.shape
    lat = np.radians(np.linspace(90, -90, h)); km = 111.2 * degrees
    gy = np.gradient(z, axis=0) / km; gx = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) / (2 * km * np.maximum(np.cos(lat), .15))[:, None]
    slope = np.clip((gx + gy) / 34, -1, 1)
    light = 1 + .42 * slope * np.where(z > 0, 1, np.interp(z, [-2500, -300], [0.0, .55]))
    rgb = np.stack([np.interp(z, XS, RGB[:, i]) for i in range(3)], -1)
    return np.clip(rgb * light[..., None], 0, 255)


def save(rgb, path, size, quality):
    Image.fromarray(rgb.astype("u1")).resize(size, Image.LANCZOS).save(path, quality=quality, method=6)


def frame(job):
    path, t, out = job
    d = netCDF4.Dataset(path); z = np.array(d["z"][:], float)
    if d["latitude"][0] < d["latitude"][-1]: z = z[::-1]
    rgb = paint(ndimage.gaussian_filter(z[:, :-1], .6, mode=("nearest", "wrap")), .1)
    size = (3072, 1536) if t <= 60 else (2048, 1024)
    save(rgb, out / f"{t}.webp", size, 72)
    return t


def today(etopo, ice, out):
    z = np.array(Image.open(etopo), dtype=np.float32)
    h, w = z.shape; z = z.reshape(h // 2, 2, w // 2, 2).mean((1, 3))
    rgb = paint(z, 1 / 30)
    mask = Image.new("L", (z.shape[1] // 2, z.shape[0] // 2)); draw = ImageDraw.Draw(mask); W, H = mask.size
    for f in json.loads(ice.read_text())["features"]:
        g = f["geometry"]
        for poly in (g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]):
            draw.polygon([((x + 180) / 360 * W, (90 - y) / 180 * H) for x, y in poly[0]], fill=255)
    m = np.array(mask.resize((z.shape[1], z.shape[0]), Image.BILINEAR), float)[..., None] / 255 * (z > 0)[..., None]
    grey = paint(np.full_like(z, 6000), 1 / 30) * (rgb.mean(-1, keepdims=True) / np.maximum(1, np.stack([np.interp(z, XS, RGB[:, i]) for i in range(3)], -1).mean(-1, keepdims=True)))
    rgb = rgb * (1 - m) + np.clip(grey * np.array([.93, .97, 1.0]), 0, 255) * m
    save(rgb, out / "today.webp", (8192, 4096), 70); save(rgb, out / "today-small.webp", (4096, 2048), 72)


def carriers(folder, coast, out):
    """The pieces of continent that carry the relief as they move, and today's coastline cut up by piece."""
    model = pygplates.RotationModel(str(folder / "Scotese_Wright_PlateModel_2023.rot"))
    feats = [f for f in pygplates.FeatureCollection(str(folder / "Scotese_Wright_PresentDay_ContinentalPolygons.gpml")) if f.get_valid_time()[1] <= 0]
    ids = sorted({f.get_reconstruction_plate_id() for f in feats}); index = {p: i for i, p in enumerate(ids)}
    verts, tris, base = [], [], 0
    kinds = np.dtype([("p", "<i2", 3), ("plate", "<u2"), ("born", "<u2"), ("kind", "u1"), ("group", "u1")])
    # Each piece is 255 in `kind`, or 254 if it is small. The skirt around it, about 380 km wide, carries land squeezed between two pieces and fades from 254 to 0.
    for skirt, f in itertools.product((.06, 0), feats):
        pid, born = f.get_reconstruction_plate_id(), f.get_valid_time()[0]
        for g in f.get_geometries():
            if not isinstance(g, pygplates.PolygonOnSphere): continue
            r = triangulate(np.array([p.to_xyz() for p in g.get_points()]), .003 if skirt else .0016, skirt)
            if r is None: continue
            v, t = r[:2]; rec = np.zeros(len(v), kinds)
            rec["p"] = np.round(v * 32767); rec["plate"] = index[pid]; rec["born"] = min(born, 60000)
            rec["kind"] = np.round(254 * np.clip(1 - r[2] / skirt, 0, 1)) if skirt else (255 if g.get_area() > .025 else 254)  # .025 of the unit sphere is about a million square kilometres
            verts.append(rec); tris.append((t + base).astype("<u4")); base += len(v)
    V, F = np.concatenate(verts), np.concatenate(tris)
    save_json(out / "carriers.json", struct.pack("<II", len(V), len(F)) + V.tobytes() + F.tobytes())

    find = pygplates.PlatePartitioner(pygplates.FeatureCollection(feats), model); segs = []
    lines = shapely.get_parts([shapely.from_geojson(json.dumps(f["geometry"])) for f in json.loads(coast.read_text())["features"]])
    for line in lines:
        if line.length < 6: continue  # leaves out small islands
        lon, lat = np.radians(np.array(line.simplify(.06).coords)[:, :2].T)
        p = np.c_[np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)]
        for a, b in zip(p, p[1:]):
            m = a + b; hit = find.partition_point(pygplates.PointOnSphere(*(m / np.linalg.norm(m))))
            if not hit: continue
            h = hit.get_feature(); segs.append((np.round(a * 32767), np.round(b * 32767), index[h.get_reconstruction_plate_id()], min(h.get_valid_time()[0], 60000)))
    L = np.array(segs, dtype=[("a", "<i2", 3), ("b", "<i2", 3), ("plate", "<u2"), ("born", "<u2")])
    save_json(out / "outline.json", L.tobytes())
    save_json(out / "rotations-scotese2018.json", quaternions(model, ids, range(0, 541, 5)))
    (out / "landscape.json").write_text(json.dumps({"plateIds": ids, "step": 5, "tMax": 540}, separators=(",", ":")))
    print(len(ids), "plates,", len(V), "vertices,", len(F), "triangles,", len(L), "coast segments")


def main():
    dem, model, etopo, ice, coast, out = map(Path, sys.argv[1:7])
    carriers(model, coast, out)
    if "--plates-only" in sys.argv: return
    land = out / "land"; land.mkdir(parents=True, exist_ok=True)
    jobs = []
    for p in dem.glob("*.nc"):
        t = float(re.search(r"_(\d+(?:\.\d+)?)Ma", p.name)[1])
        assert t % 5 == 0, p.name
        jobs.append((p, int(t), land))
    with ProcessPoolExecutor(4) as pool:
        done = sorted(pool.map(frame, jobs))
    print(len(done), "landscapes,", round(sum(f.stat().st_size for f in land.glob("*.webp")) / 1e6, 1), "MB")
    today(etopo, ice, out)
    print("today:", [(f.name, round(f.stat().st_size / 1e6, 2)) for f in out.glob("today*.webp")], "MB")


if __name__ == "__main__":
    main()
