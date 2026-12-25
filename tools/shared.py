"""Shared by the two build scripts: filling shapes on a sphere with triangles, rotation tables and file writing."""
import base64, json
import numpy as np
import shapely

CELL = 0.06  # triangle size on the unit sphere, about 380 km


def save(path, data):
    """Binary data as base64 inside JSON: some web hosts refuse unknown file types such as .bin."""
    path.write_text(json.dumps({"base64": base64.b64encode(data).decode()}))


def triangulate(xyz, tol, skirt=0):
    """Fill a polygon on the sphere with small triangles, working in an equal-area plane.

    With `skirt` (radians) it fills a band around the polygon instead, and also returns how far each corner is from the polygon."""
    c = xyz.mean(0); c /= np.linalg.norm(c)
    e = np.cross([0, 0, 1.0] if abs(c[2]) < .9 else [1.0, 0, 0], c); e /= np.linalg.norm(e); n = np.cross(c, e)
    k = np.sqrt(2 / np.maximum(1 + xyz @ c, 1e-6))
    poly = shapely.Polygon(np.c_[k * (xyz @ e), k * (xyz @ n)]).buffer(tol, join_style="mitre", mitre_limit=1.5).simplify(tol)  # the small buffer closes seams between pieces
    if poly.is_empty: return None
    core = poly
    if skirt: poly = core.buffer(skirt, quad_segs=3).simplify(tol).difference(core.buffer(-.01))  # starts a little inside, so no gap shows
    x0, y0, x1, y1 = poly.bounds
    cell = CELL / 2 if skirt else CELL
    gx, gy = np.meshgrid(np.arange(np.floor(x0 / cell), np.ceil(x1 / cell)) * cell, np.arange(np.floor(y0 / cell), np.ceil(y1 / cell)) * cell)
    parts = shapely.intersection(shapely.box(gx.ravel(), gy.ravel(), gx.ravel() + cell, gy.ravel() + cell), poly)
    tris = shapely.get_parts(shapely.constrained_delaunay_triangles(parts[~shapely.is_empty(parts)]))
    tris = tris[shapely.area(tris) > 1e-9]
    if not len(tris): return None
    p = shapely.get_coordinates(tris).reshape(-1, 4, 2)[:, :3].reshape(-1, 2)
    u, inv = np.unique(np.round(p, 6), axis=0, return_inverse=True)
    r2 = (u ** 2).sum(1); s = np.sqrt(np.maximum(1 - r2 / 4, 0))
    v = np.outer(1 - r2 / 2, c) + (s * u[:, 0])[:, None] * e + (s * u[:, 1])[:, None] * n
    f = inv.reshape(-1, 3)
    a, b, d = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    flip = np.einsum("ij,ij->i", np.cross(b - a, d - a), a) < 0
    f[flip] = f[flip][:, ::-1]
    return (v, f, shapely.distance(core, shapely.points(u))) if skirt else (v, f)


def quaternions(model, ids, times):
    """One rotation per plate per time step, as 16-bit numbers."""
    q = np.zeros((len(ids), len(times), 4))
    for i, pid in enumerate(ids):
        for j, t in enumerate(times):
            pole, a = model.get_rotation(float(t), int(pid)).get_euler_pole_and_angle(); x, y, z = pole.to_xyz()
            q[i, j] = [x * np.sin(a / 2), y * np.sin(a / 2), z * np.sin(a / 2), np.cos(a / 2)]
            if j and q[i, j] @ q[i, j - 1] < 0: q[i, j] *= -1
    return np.round(q * 32767).astype("<i2").tobytes()
