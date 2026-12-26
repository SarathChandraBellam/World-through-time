"""Build the ancient landscapes: one height map every 5 million years, and the plates that carry them.

Inputs:
  <dem>       Scotese & Wright 2018 PaleoDEMs, 6 arc-minute NetCDF files (CC BY 4.0)   https://zenodo.org/records/5460860
  <plates>    folder with Scotese_Wright_PlateModel_2023.rot and
              Scotese_Wright_PresentDay_ContinentalPolygons.gpml                       https://zenodo.org/records/24455118
              This is the PALEOMAP plate model, published under CC BY 4.0 at           https://zenodo.org/records/10596610
              (compared: rotations are the same, shapes are the same but for one tiny difference, a few plate numbers differ)
  <coast>     ne_50m_coastline.geojson, Natural Earth (public domain)

Usage: python tools/build_landscapes.py <dem> <plates> <coast> <output dir>
Needs: pygplates numpy scipy shapely pillow netCDF4
Each map is one grey image with two halves. The top half is the height, the bottom half is light and shadow on the slopes.
The browser adds the colours (src/landscapes.ts), so a coast stays sharp at every zoom.
"""
import itertools, json, re, struct, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import netCDF4
import numpy as np
import pygplates
import shapely
from PIL import Image
from scipy import ndimage
from shared import quaternions, save as save_json, triangulate

TOP = 7000  # metres


def grey(z):
    """Height as a number from 18 to 238, with 128 at sea level. The steps are finest near the coast: less than a metre there, about 120 m on the highest peaks."""
    return 128 + np.sign(z) * 110 * np.sqrt(np.clip(np.abs(z), 0, TOP) / TOP)


def slopes(z, degrees):
    """Light from the north-west. 128 is flat ground."""
    lat = np.radians(np.linspace(90, -90, len(z))); km = 111.2 * degrees
    gy = np.gradient(z, axis=0) / km; gx = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) / (2 * km * np.maximum(np.cos(lat), .15))[:, None]
    return 128 + 100 * np.clip((gx + gy) / 34, -1, 1) * np.where(z > 0, 1, np.interp(z, [-2500, -300], [.25, .6]))


def frame(job):
    path, t, out = job
    d = netCDF4.Dataset(path); z = np.array(d["z"][:], float)
    if d["latitude"][0] < d["latitude"][-1]: z = z[::-1]
    z = ndimage.gaussian_filter(z[:, :-1] if z.shape[1] % 2 else z, .6, mode=("nearest", "wrap"))
    wide, quality = (2880, 64) if t <= 100 else (2048, 72)
    halves = [Image.fromarray(np.clip(np.round(x[:-1]), 0, 255).astype("u1")).resize((wide, wide // 2), Image.LANCZOS) for x in (grey(z), slopes(z, .1))]
    both = Image.new("L", (wide, wide)); both.paste(halves[0], (0, 0)); both.paste(halves[1], (0, wide // 2))
    both.save(out / f"{t}.webp", quality=quality, method=5)
    return t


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
    dem, model, coast, out = map(Path, sys.argv[1:5])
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


if __name__ == "__main__":
    main()
