"""Build the map layers for people, states and cultures.

Inputs:
  <states>     cliopatria.geojson, Cliopatria v0.2.2 (CC BY 4.0)                       https://zenodo.org/records/24518977
  <sites>      p3k14c_scrubbed_fuzzed.csv, p3k14c 2025.07 (data CC0)                   https://zenodo.org/records/16394072
  <curve>      intcal20.14c, the IntCal20 radiocarbon curve                            https://intcal.org/curves/intcal20.14c
  <languages>  folder with languoid.csv, Glottolog 5.3 (CC BY 4.0)                     https://zenodo.org/records/24104033
  <roads>      route segments of Itiner-e as ndjson (CC BY 4.0)                        https://itiner-e.org
  <silk>       silk_roads.geojson by K. D. Kovacs, after Williams and OWTRAD (CC BY 4.0) https://zenodo.org/records/22734751

Usage: python tools/build_history.py <states> <sites> <curve> <languages> <roads> <silk> <output dir>
Needs: numpy shapely
"""
import base64, collections, csv, json, struct, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
import shapely

Q = 60           # map units per degree for state shapes: about 2 km
SIMPLE = .1      # shapes are simplified to about 11 km
COLORS = 10
CHUNKS = [-3400, 1, 700, 1200, 1500, 1700, 1800, 1870, 1930, 2025]
# Lands of one overseas empire share a colour. Everything else has its own.
EMPIRES = {"British": ["British Empire"], "Spanish": ["Spanish Empire"], "Portuguese": ["Portuguese Empire"],
           "Dutch": ["Dutch Republic", "Batavian Republic", "Netherlands"],
           "French": ["French Third Republic", "French Fourth Republic", "First French Empire", "Second French Empire", "Bourbon Kingdom of France", "Vichy France",
                      "French Directory", "French First Republic", "French Consulate", "French Second Republic"]}
GROUP = {f"({n})": k for k, names in EMPIRES.items() for n in names}


def pack(b): return base64.b64encode(b).decode()
def write(path, obj): path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def rings(poly):
    """Whole-number corners of a polygon, each step short enough for one signed byte."""
    out = []
    for hole, ring in [(0, poly.exterior)] + [(1, r) for r in poly.interiors if shapely.Polygon(r).area >= .05]:
        p = np.round(shapely.get_coordinates(ring) * Q).astype(int); d = np.diff(p, axis=0); n = np.ceil(np.abs(d).max(1) / 120).astype(int)
        i = np.repeat(np.arange(len(d)), n); k = np.arange(len(i)) - np.repeat(np.cumsum(n) - n, n)
        p = np.round(p[i] + d[i] * (k / n[i])[:, None]).astype(int)
        if len(p) > 2: out.append((hole, p))
    return out


def shape(features):
    done = []
    for f in features:
        g = shapely.make_valid(shapely.simplify(shapely.geometry.shape(f["geometry"]), SIMPLE))
        parts = sorted((p for p in shapely.get_parts(g) if p.geom_type == "Polygon"), key=lambda p: -p.area)
        parts = [p for i, p in enumerate(parts) if i == 0 or p.area >= .05]
        if not parts: continue
        packed = [r for p in parts for r in rings(p)]
        if not packed: continue
        b = struct.pack("<H", len(packed))
        for hole, p in packed: b += struct.pack("<HHhh", len(p), hole, *p[0]) + np.diff(p, axis=0).astype("i1").tobytes()
        c = parts[0].centroid; c = c if parts[0].contains(c) else parts[0].representative_point()
        rough = shapely.union_all(shapely.buffer(shapely.simplify(parts[:40], .4), .35, quad_segs=1))
        q = f["properties"]; done.append(dict(name=q["Name"], a=q["FromYear"], b=q["ToYear"], group=next((GROUP[m] for m in q["MemberOf"].split(";") if m in GROUP), q["Name"]),
                                              part=q["Part"] if q["Part"] != q["Name"] else "", bytes=b, at=(round(c.y, 1), round(c.x, 1)), area=q["Area"] or 0, box=rough))
    return done


def paint(slices):
    """Give neighbours that exist at the same time different colours, as far as ten colours allow."""
    clash = collections.defaultdict(collections.Counter); size = collections.Counter()
    box = np.array([s["box"] for s in slices]); a, b = (np.array([s[k] for s in slices]) for k in "ab")
    i, j = shapely.STRtree(box).query(box); near = (i < j) & (np.minimum(b[i], b[j]) >= np.maximum(a[i], a[j])); i, j = i[near], j[near]
    shapely.prepare(box); touch = shapely.intersects(box[i], box[j]); i, j = np.r_[i[touch], j[touch]], np.r_[j[touch], i[touch]]
    for p, q in zip(i, j):
        x, y = slices[p], slices[q]; years = min(x["b"], y["b"]) - max(x["a"], y["a"]) + 1
        if years > 0 and x["group"] != y["group"]: clash[x["group"]][y["group"]] += years * min(x["area"], y["area"]) ** .5
    for s in slices: size[s["group"]] += s["area"] * (s["b"] - s["a"] + 1)
    color = {}
    for n, (g, _) in enumerate(size.most_common()):
        cost = [0.] * COLORS
        for h, w in clash[g].items():
            if h in color: cost[color[h]] += w
        color[g] = min(range(COLORS), key=lambda k: (cost[k], (k - n) % COLORS))
    return color


def states(path, out):
    # Names in brackets are groups, such as "(Holy Roman Empire)". Their members cover them completely, so only the members are drawn.
    every = json.loads(path.read_text())["features"]
    feats = [f for f in every if f["properties"]["Type"] == "POLITY" and f["geometry"] and not f["properties"]["Name"].startswith("(")]
    weight = collections.Counter(m for f in feats for m in f["properties"]["MemberOf"].split(";") if m)
    for f in feats: f["properties"]["Part"] = max([m for m in f["properties"]["MemberOf"].split(";") if m], key=lambda m: weight[m], default="").strip("()")
    with ProcessPoolExecutor(4) as ex: slices = [s for part in ex.map(shape, [feats[i::16] for i in range(16)]) for s in part]
    slices.sort(key=lambda s: (s["name"], s["a"])); merged = []
    for s in slices:
        m = merged[-1] if merged else None
        if m and m["name"] == s["name"] and m["bytes"] == s["bytes"] and m["part"] == s["part"] and s["a"] <= m["b"] + 1: m["b"] = max(m["b"], s["b"])
        else: merged.append(s)
    color = paint(merged); index = []
    for n, (lo, hi) in enumerate(zip(CHUNKS[:-1], CHUNKS[1:])):
        blob, where, rows, parts = bytearray(), {}, [], [""]
        for s in merged:
            if s["a"] >= hi or s["b"] < lo: continue
            if s["bytes"] not in where: where[s["bytes"]] = len(blob); blob += s["bytes"]
            if s["part"] not in parts: parts.append(s["part"])
            rows.append([s["name"], s["a"], s["b"], color[s["group"]], where[s["bytes"]], *s["at"], round(s["area"] / 1000), parts.index(s["part"])])
        write(out / f"states-{n}.json", {"from": lo, "to": hi - 1, "parts": parts, "slices": rows, "base64": pack(bytes(blob))}); index.append([lo, hi - 1])
        print("states", lo, hi, len(rows), "slices", (out / f"states-{n}.json").stat().st_size // 1000, "kB")
    life = {}
    for s in merged: n = s["name"]; a, b = life.get(n, (9999, -9999)); life[n] = (min(a, s["a"]), max(b, s["b"]))
    write(out / "states.json", {"unitsPerDegree": Q, "chunks": index, "names": [[n, *v] for n, v in sorted(life.items())]})


def sites(path, curve, out):
    """Where dated archaeological finds come from, and when. Radiocarbon years become calendar years with IntCal20."""
    c = np.array([[float(x) for x in l.split(",")[:2]] for l in curve.read_text(encoding="latin-1").splitlines() if l[:1].isdigit()])[::-1]
    cal, rc = c[:, 0], np.maximum.accumulate(c[:, 1]); cells = collections.defaultdict(list)
    for r in csv.DictReader(open(path, encoding="utf8", errors="replace")):
        try: age, lat, lon = float(r["Age"]), float(r["Lat"]), float(r["Long"])
        except ValueError: continue
        if 100 <= age <= 45000 and abs(lat) <= 90 and abs(lon) <= 180 and (lat or lon): cells[round(lat * 4), round(lon * 4)].append(float(np.interp(age, rc, cal)))
    rows = []
    for (lat, lon), ages in cells.items():
        spans = []
        for a in sorted(ages):
            w = max(250, .04 * a)
            if spans and a - w <= spans[-1][1]: spans[-1][1] = a + w
            else: spans.append([max(0, a - w), a + w])
        rows += [(round(lat / 4 * 180), round(lon / 4 * 180), int(a), int(b)) for a, b in spans]
    a = np.array(rows); order = np.argsort(a[:, 3]); a = a[order]
    write(out / "sites.json", {"count": len(a), "base64": pack(a[:, :2].astype("<i2").tobytes() + a[:, 2:].astype("<u2").tobytes())})
    print("sites", len(cells), "cells", len(a), "spans", (out / "sites.json").stat().st_size // 1000, "kB")


def languages(folder, out):
    rows = list(csv.DictReader(open(folder / "languoid.csv", encoding="utf8"))); name = {r["id"]: r["name"] for r in rows}; parent = {r["id"]: r["parent_id"] for r in rows}
    def bantu(i):
        while i:
            if i == "narr1281": return True
            i = parent.get(i)
        return False
    pts = [(float(r["latitude"]), float(r["longitude"]), "Bantu" if bantu(r["id"]) else name.get(r["family_id"], "Isolate")) for r in rows if r["level"] == "language" and r["latitude"] and r["bookkeeping"] != "True"]
    count = collections.Counter(p[2] for p in pts); fam = [k for k, _ in count.most_common()]; at = {k: i for i, k in enumerate(fam)}
    a = np.array([[round(p[0] * 180), round(p[1] * 180), at[p[2]]] for p in pts], "<i2")
    write(out / "languages.json", {"families": [[k, count[k]] for k in fam], "count": len(a), "base64": pack(a.T.tobytes())})
    print("languages", len(a), count.most_common(14))


def routes(roads, silk, out):
    groups = {}; seen = collections.Counter()
    def add(key, line, tol):
        p = np.round(np.array(shapely.simplify(shapely.LineString(line), tol).coords)[:, :2] * 180).astype(int); groups.setdefault(key, []).extend([*a[::-1], *b[::-1]] for a, b in zip(p[:-1], p[1:]) if (a != b).any())
    for l in open(roads, encoding="utf8"):
        f = json.loads(l); q = f["properties"]; seen[q["type"], q["segmentCertainty"]] += 1
        if q["type"] != "Main Road" or not f["geometry"]: continue
        g = f["geometry"]
        for line in g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]: add("roman-sure" if q["segmentCertainty"] == "Certain" else "roman-unsure", line, .02)
    for f in json.loads(silk.read_text())["features"]:
        for line in f["geometry"]["coordinates"]: seen[f["properties"]["label"]] += 1; add("silk-sea" if "sea" in f["properties"]["label"].lower() or "marit" in f["properties"]["label"].lower() else "silk-land", line, .05)
    print(seen.most_common(16)); print({k: len(v) for k, v in groups.items()})
    write(out / "routes.json", {k: pack(np.array(v, "<i2").tobytes()) for k, v in groups.items()})


if __name__ == "__main__":
    a = [Path(x) for x in sys.argv[1:8]]; out = a[6]
    want = sys.argv[8:] or ["states", "sites", "languages", "routes"]
    if "states" in want: states(a[0], out)
    if "sites" in want: sites(a[1], a[2], out)
    if "languages" in want: languages(a[3], out)
    if "routes" in want: routes(a[4], a[5], out)
