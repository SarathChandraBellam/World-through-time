"""Build the data files behind the "Geological evolution" topic.

Inputs (CC BY 4.0 unless noted):
  <models>/mul  Muller et al. 2022 v1.2.4   https://zenodo.org/records/13636799
  <models>/mer  Merdith et al. 2021 v1.2.4  https://zenodo.org/records/13635864
  <coast>       AGE_mosaic.tif, De Groeve et al. 2022  https://doi.org/10.21942/uva.17215094.v1
  <countries>   ne_50m_admin_0_countries.geojson, Natural Earth (public domain), used only to colour each piece by modern continent

Usage: python tools/build_geology.py <models dir> <AGE_mosaic.tif> <countries.geojson> <output dir>
Needs: pygplates numpy scipy shapely pillow
"""
import json, struct, sys
from pathlib import Path
import numpy as np
import pygplates
import shapely
import shapely.geometry
from PIL import Image
from scipy import ndimage
from shared import quaternions, save, triangulate

MODELS, COAST, COUNTRIES, OUT = map(Path, sys.argv[1:5])
OUT.mkdir(parents=True, exist_ok=True)
T_MAX, STEP = 600, 5          # million years
SIMPLIFY = {0: 0.0016, 1: 0.0007}


GROUPS = ["other", "north-america", "south-america", "eurasia", "india", "africa", "australia", "antarctica"]


CONTINENTS = {"North America": 1, "South America": 2, "Europe": 3, "Asia": 3, "Africa": 5, "Oceania": 6, "Antarctica": 7}
SUBCONTINENT = {"India", "Pakistan", "Bangladesh", "Sri Lanka", "Nepal", "Bhutan", "Maldives"}


class Groups:
    """Colour group of each piece: the modern continent it lies in, corrected for India and Arabia by what it moved with."""

    def __init__(self, model):
        rows = [(shapely.geometry.shape(f["geometry"]), f["properties"]) for f in json.loads(COUNTRIES.read_text())["features"]]
        self.tree = shapely.STRtree([g for g, _ in rows]); self.props = [p for _, p in rows]; self.model = model

    def with_plate(self, xyz, pid, other):
        """Did this piece stay put relative to another plate over the last 100 million years?"""
        p = pygplates.PointOnSphere(*xyz)
        q = self.model.get_rotation(100.0, other).get_inverse() * self.model.get_rotation(100.0, pid) * p
        return np.degrees(pygplates.GeometryOnSphere.distance(p, q)) < 8

    def of(self, xyz, pid):
        c = xyz.mean(0); c /= np.linalg.norm(c)
        lat, lon = np.degrees(np.arcsin(c[2])), np.degrees(np.arctan2(c[1], c[0]))
        if lat < -62: return 7
        props = self.props[self.tree.nearest(shapely.Point(lon, lat))]
        g = 4 if props["ADMIN"] in SUBCONTINENT else CONTINENTS.get(props["CONTINENT"], 0)
        if g == 4 and not self.with_plate(c, pid, 501): return 3
        if g == 3 and self.with_plate(c, pid, 501) and 60 < lon < 98 and lat < 38: return 4
        if g == 3 and lon > 34 and lat < 38 and lon < 60 and self.with_plate(c, pid, 701): return 5
        return g


def plates():
    files = {0: MODELS / "mul/Continents/shapes_continents.gpml", 1: MODELS / "mul/Coastlines/shapes_coastlines_Merdith_etal.gpmlz"}
    feats = [(kind, f) for kind, p in files.items() for f in pygplates.FeatureCollection(str(p))]
    ids = sorted({f.get_reconstruction_plate_id() for _, f in feats})
    index = {p: i for i, p in enumerate(ids)}
    verts, tris, base = [], [], 0
    groups = Groups(pygplates.RotationModel(str(MODELS / "mul/optimisation/1000_0_rotfile_MantleOpt.rot")))
    for kind, f in feats:
        born, gone = f.get_valid_time(); pid = f.get_reconstruction_plate_id()
        if gone > 0: continue
        for g in f.get_geometries():
            if not isinstance(g, pygplates.PolygonOnSphere): continue
            xyz = np.array([p.to_xyz() for p in g.get_points()])
            r = triangulate(xyz, SIMPLIFY[kind])
            if r is None: continue
            v, t = r
            rec = np.zeros(len(v), dtype=[("p", "<i2", 3), ("plate", "<u2"), ("born", "<u2"), ("kind", "u1"), ("group", "u1")])
            rec["p"] = np.round(v * 32767); rec["plate"] = index[pid]; rec["born"] = min(born, 60000); rec["kind"] = kind; rec["group"] = groups.of(xyz, pid)
            verts.append(rec); tris.append((t + base).astype("<u4")); base += len(v)
    V, F = np.concatenate(verts), np.concatenate(tris)
    save(OUT / "plates.json", struct.pack("<II", len(V), len(F)) + V.tobytes() + F.tobytes())
    rots = {"muller2022": MODELS / "mul/optimisation/1000_0_rotfile_MantleOpt.rot", "merdith2021": MODELS / "mer/Rotations/1000_0_rotfile_Merdith_etal.rot"}
    times = list(range(0, T_MAX + 1, STEP))
    for name, path in rots.items():
        save(OUT / f"rotations-{name}.json", quaternions(pygplates.RotationModel(str(path)), ids, times))
    print("vertices", len(V), "triangles", len(F), "plates", len(ids))
    return {"plateIds": ids, "groups": GROUPS, "step": STEP, "tMax": T_MAX, "models": list(rots)}


BRIDGES = [  # id, two present-day land points (lat, lon 0..360), search window (lat0, lat1, lon0, lon1)
    ("bering", (66.8, 184), (65.2, 197), (50, 74, 165, 210)),
    ("doggerland", (52.6, 1.0), (52.3, 6.0), (48, 62, -8, 14)),
    ("sunda", (3.5, 102.3), (-7.3, 110.0), (-12, 14, 95, 120)),
    ("torres", (-14.0, 143.0), (-8.0, 143.0), (-20, -5, 130, 150)),
    ("bass", (-37.5, 146.0), (-42.0, 146.5), (-45, -35, 140, 150)),
    ("palk", (10.5, 78.5), (7.5, 80.7), (5, 15, 75, 85)),
]


def coast():
    Image.MAX_IMAGE_PIXELS = None
    a = np.array(Image.open(COAST)); h, w = a.shape; d = 1 / 30
    img = np.where(a < 0, 60, np.round(a / 5)).astype("u1")
    rows = np.clip(((np.arange(4096) + .5) * 180 / 4096 / d).astype(int), 0, h - 1)
    cols = np.clip(((np.arange(8192) + .5) * 360 / 8192 / d).astype(int), 0, w - 1)
    small = Image.fromarray(img[np.ix_(rows, cols)] * 4)
    small.save(OUT / "coast-age.png", optimize=True); small.resize((4096, 2048), Image.NEAREST).save(OUT / "coast-age-small.png", optimize=True)
    out = {}
    for name, p, q, (la0, la1, lo0, lo1) in BRIDGES:
        r = np.arange(int((90 - la1) / d), int((90 - la0) / d)); c = np.arange(int((lo0 + 180) / d), int((lo1 + 180) / d)) % w
        win = a[np.ix_(r, c)]; land = np.argwhere(win == 0)
        def near(pt):
            t = np.array([(la1 - pt[0]) / d, (pt[1] - lo0) / d]); return tuple(land[((land - t) ** 2).sum(1).argmin()])
        s, e = near(p), near(q); last = None
        for k in range(0, 261, 5):
            lab, _ = ndimage.label((win >= 0) & (win <= k))
            if lab[s] == lab[e]: last = k / 10; break
        out[name] = last
    print("last joined, thousand years ago:", out)
    return out


meta = plates(); meta["bridges"] = coast()
(OUT / "geology.json").write_text(json.dumps(meta, separators=(",", ":")))
