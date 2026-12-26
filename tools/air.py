"""The air around the car of web/car.js: a wind tunnel in numbers.

    node tools/car_triangles.mjs data/air          the car as triangles, wings up and wings flat
    python tools/air.py data/air                   writes web/data/air_corner.bin and air_straight.bin, about an hour on four cores

A lattice Boltzmann method (19 directions, regularised, with the Smagorinsky model for small eddies)
on cells of 2.75 cm. The gap under the floor is only two such cells high, so the lowest 45 cm around the
car are calculated a second time on cells half that size, with the first result as their surroundings. The road moves and the wheels turn. Only the right half of the car is calculated,
because the left one is its mirror image. The Reynolds number is far below that of a real car, so the
picture of the flow is right, but no forces are taken from it.
"""

import gzip
import sys
import time
from pathlib import Path

import numpy as np
from numba import njit, prange
from scipy import ndimage

FRONT, H = 6.0, 0.0275  # where the air comes in (metres before the middle), size of a cell
SIZE = (418, 100, 80)  # cells along the flow, up, and to the side
U, NU, SMALL, SLIP = 0.1, 5e-4, 0.14, 0.85  # speed and viscosity of the lattice, Smagorinsky constant,
# and how freely air slides along the body: a real boundary layer is thinner than a cell
AXLE, RADIUS = 1.7, 0.354
NEAR_FRONT, NEAR_H, NEAR_SIZE = 2.6, 0.01375, (396, 33, 84)  # the second, finer calculation around the floor

C = np.array(
    [
        [0, 0, 0],
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
        [1, 1, 0],
        [-1, -1, 0],
        [1, -1, 0],
        [-1, 1, 0],
        [1, 0, 1],
        [-1, 0, -1],
        [1, 0, -1],
        [-1, 0, 1],
        [0, 1, 1],
        [0, -1, -1],
        [0, 1, -1],
        [0, -1, 1],
    ],
    np.int64,
)
W = np.array([1 / 3] + [1 / 18] * 6 + [1 / 36] * 12, np.float32)
find = lambda c: int(np.where((C == c).all(1))[0][0])
BACK = np.array([find(-c) for c in C])
FLIP_Y = np.array([find(c * [1, -1, 1]) for c in C])
FLIP_Z = np.array([find(c * [1, 1, -1]) for c in C])


def solid(path: Path, FRONT=FRONT, H=H, SIZE=SIZE) -> np.ndarray:
    """Which cells the car fills: 0 air, 1 body, 2 front wheel, 3 rear wheel."""
    corner = np.fromfile(path, np.float32).reshape(-1, 3, 4)
    out = np.zeros(SIZE, np.int8)
    for kind in (0, 1, 2):
        p = corner[corner[:, 0, 3] == kind][:, :, :3].astype(np.float64)
        p = np.stack([(FRONT - p[..., 0]) / H, p[..., 1] / H, p[..., 2] / H], -1)
        shell = np.zeros(SIZE, bool)
        size = np.linalg.norm(p[:, 1:] - p[:, :1], axis=-1).max(1)
        for n in (1, 2, 4, 8, 16, 32, 64, 128):  # large triangles get more points
            part = p[(size > n * 0.35 / 2 if n > 1 else size >= 0) & (size <= n * 0.35 if n < 128 else True)]
            for a in range(n + 1):
                for b in range(n + 1 - a):
                    q = np.floor(
                        part[:, 0] + (part[:, 1] - part[:, 0]) * a / n + (part[:, 2] - part[:, 0]) * b / n
                    ).astype(int)
                    q = q[((q >= 0) & (q < SIZE)).all(1)]
                    shell[tuple(q.T)] = True
        air, _ = ndimage.label(~shell)
        out[(air != air[2, -2, -2])] = kind + 1  # whatever the air cannot reach is full
    # In the narrow wedge where a tyre meets the road, two moving walls would squeeze the air too hard.
    for kind in (2, 3):
        near = np.argmax(out == kind, axis=1)
        for j in range(3):
            out[:, j][(out == kind).any(1) & (near <= 3) & (near > j)] = kind
    return out


@njit(parallel=True, fastmath=True, cache=True)
def step(f, g, kind, plain, tau0, front, size_of_cell):
    nx, ny, nz = kind.shape
    flat, new = f.reshape(-1), g.reshape(-1)
    away = np.empty(19, np.int64)  # how far the source of each direction lies in memory
    for q in range(19):
        away[q] = ((C[q, 0] * ny + C[q, 1]) * nz + C[q, 2]) * 19 - q
    for i in prange(nx):
        h = np.empty(19, np.float32)
        for j in range(ny):
            for k in range(nz):
                if kind[i, j, k]:
                    continue
                here = ((i * ny + j) * nz + k) * 19
                if plain[i, j, k]:  # only air around: nothing to look up
                    for q in range(19):
                        h[q] = flat[np.uint64(here - away[q])]
                else:  # the air in this cell a moment ago
                    sx = 0.0
                    sy = 0.0
                    sz = 0.0
                    for q in range(19):
                        sx += f[i, j, k, q] * C[q, 0]
                        sy += f[i, j, k, q] * C[q, 1]
                        sz += f[i, j, k, q] * C[q, 2]
                for q in range(0 if plain[i, j, k] else 19):
                    a, b, c, s = i - C[q, 0], j - C[q, 1], k - C[q, 2], q
                    if c < 0:  # the middle of the car: a mirror
                        c, s = 0, FLIP_Z[s]
                    if b < 0:  # the road moves with the air and does not slow it
                        b, s = 0, FLIP_Y[s]
                    if a < 0 or b >= ny or c >= nz:  # far away: undisturbed air
                        cu = C[q, 0] * U
                        h[q] = W[q] * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * U * U)
                        continue
                    if a >= nx:
                        a = nx - 1
                    if kind[a, b, c]:
                        w = 6 * W[q] * SLIP * (C[q, 0] * sx + C[q, 1] * sy + C[q, 2] * sz)
                        if kind[a, b, c] > 1:  # a turning wheel
                            x0 = (front - (AXLE if kind[a, b, c] == 2 else -AXLE)) / size_of_cell
                            dx, dy = (a + i) / 2 + 0.5 - x0, (b + j) / 2 + 0.5 - RADIUS / size_of_cell
                            # close to the road the wheel is taken as still, or it would pump air into the wedge
                            w = (
                                6
                                * W[q]
                                * (C[q, 0] * -dy + C[q, 1] * dx)
                                * U
                                * size_of_cell
                                / RADIUS
                                * min(1.0, max(0.0, (j * size_of_cell - 0.1) / 0.1))
                            )
                        h[q] = f[i, j, k, BACK[q]] + w
                        continue
                    h[q] = f[a, b, c, s]
                r = 0.0
                ux = 0.0
                uy = 0.0
                uz = 0.0
                for q in range(19):
                    r += h[q]
                    ux += h[q] * C[q, 0]
                    uy += h[q] * C[q, 1]
                    uz += h[q] * C[q, 2]
                ux /= r
                uy /= r
                uz /= r
                fast = np.sqrt(ux * ux + uy * uy + uz * uz)
                if fast > 0.3:  # three times the speed of the car: only at sharp edges
                    ux *= 0.3 / fast
                    uy *= 0.3 / fast
                    uz *= 0.3 / fast
                uu = 1.5 * (ux * ux + uy * uy + uz * uz)
                xx = 0.0
                yy = 0.0
                zz = 0.0
                xy = 0.0
                xz = 0.0
                yz = 0.0
                for q in range(19):
                    cu = 3 * (C[q, 0] * ux + C[q, 1] * uy + C[q, 2] * uz)
                    e = h[q] - W[q] * r * (1 + cu + 0.5 * cu * cu - uu)
                    xx += e * C[q, 0] * C[q, 0]
                    yy += e * C[q, 1] * C[q, 1]
                    zz += e * C[q, 2] * C[q, 2]
                    xy += e * C[q, 0] * C[q, 1]
                    xz += e * C[q, 0] * C[q, 2]
                    yz += e * C[q, 1] * C[q, 2]
                size = np.sqrt(xx * xx + yy * yy + zz * zz + 2 * (xy * xy + xz * xz + yz * yz))
                tau = 0.5 * (tau0 + np.sqrt(tau0 * tau0 + 18 * 1.4142 * SMALL * SMALL * size / r))
                keep = 1 - 1 / tau
                for q in range(19):
                    cx, cy, cz = C[q, 0], C[q, 1], C[q, 2]
                    cu = 3 * (cx * ux + cy * uy + cz * uz)
                    pi = (
                        (cx * cx - 1 / 3) * xx
                        + (cy * cy - 1 / 3) * yy
                        + (cz * cz - 1 / 3) * zz
                        + 2 * (cx * cy * xy + cx * cz * xz + cy * cz * yz)
                    )
                    new[np.uint64(here + q)] = W[q] * (r * (1 + cu + 0.5 * cu * cu - uu) + keep * 4.5 * pi)


@njit(parallel=True, fastmath=True, cache=True)
def add(f, total):
    nx, ny, nz, _ = f.shape
    for i in prange(nx):
        for j in range(ny):
            for k in range(nz):
                r = 0.0
                x = 0.0
                y = 0.0
                z = 0.0
                for q in range(19):
                    r += f[i, j, k, q]
                    x += f[i, j, k, q] * C[q, 0]
                    y += f[i, j, k, q] * C[q, 1]
                    z += f[i, j, k, q] * C[q, 2]
                total[i, j, k, 0] += x / r
                total[i, j, k, 1] += y / r
                total[i, j, k, 2] += z / r
                total[i, j, k, 3] += r


def still(flow: np.ndarray) -> np.ndarray:
    """Air that moves as given, without friction inside it."""
    u, r = flow[..., :3].astype(np.float32) * U, 1 + flow[..., 3:].astype(np.float32) * 1.5 * U * U
    cu = 3 * np.einsum("...a,qa->...q", u, C.astype(np.float32))
    return (W * r * (1 + cu + 0.5 * cu * cu - 1.5 * (u * u).sum(-1, keepdims=True))).astype(np.float32)


def closer(flow: np.ndarray, path: Path, note: str):
    """The finer calculation around the floor."""
    kind = solid(path, NEAR_FRONT, NEAR_H, NEAR_SIZE)
    x, y, z = [np.arange(n) + 0.5 for n in NEAR_SIZE]
    at = np.stack(
        np.meshgrid(
            (FRONT - NEAR_FRONT + x * NEAR_H) / H - 0.5, y * NEAR_H / H - 0.5, z * NEAR_H / H - 0.5, indexing="ij"
        )
    )
    around = np.stack(
        [ndimage.map_coordinates(flow[..., k].astype(np.float32), at, order=1, mode="nearest") for k in range(4)], -1
    )
    around = np.clip(around, [-2.5, -2.5, -2.5, -6], [2.5, 2.5, 2.5, 3])
    return run(kind, 3600, 2400, note, around, NEAR_FRONT, NEAR_H), kind


def run(kind: np.ndarray, warm: int, count: int, note: str = "", around: np.ndarray | None = None, front=FRONT, h=H):
    """The mean flow (speed as a share of the car's, pressure coefficient). around: the flow to start from and to keep at the edges."""
    shape = kind.shape
    if around is None:
        cu = C[:, 0] * U
        f = np.empty((*shape, 19), np.float32)
        f[:] = W * (1 + 3 * cu + 4.5 * cu**2 - 1.5 * U**2)
    else:
        f = still(around)
        edges = [(e, f[e].copy()) for e in (np.s_[0], np.s_[-1], np.s_[:, -1], np.s_[:, :, -1])]
    g, total, start = f.copy(), np.zeros((*shape, 4), np.float32), time.time()
    plain = ndimage.binary_erosion(kind == 0, np.ones((3, 3, 3)))  # False along every wall and edge
    for n in range(warm + count):
        late = n >= warm and n % 4 == 0
        thick = (
            0.03 * max(0.0, 1 - n / (0.35 * warm)) ** 2
        )  # thick air at first, so that the start makes no shock waves
        tau = np.float32(3 * (NU + thick) + 0.5)
        step(f, g, kind, plain, tau, front, h)
        f, g = g, f
        if around is not None:
            for e, value in edges:
                f[e] = value
        if late:
            add(f, total)
        if n % 500 == 0:
            print(
                note, n, round(time.time() - start), "s", float(np.abs(f[shape[0] // 2, 20, 20:30]).max()), flush=True
            )
    total /= len(range(0, count, 4))
    out = np.concatenate([total[..., :3] / U, (total[..., 3:] - 1) / 3 / (0.5 * U * U)], -1)
    out[kind > 0] = 0
    return out


# What the page gets: a box around the car on a grid of 4 cm, four signed bytes a point.
BOX, GRID = ((3.8, -4.4), (0.0, 1.56), (0.0, 1.32)), 0.04


def smooth(flow, kind):
    # Inside the car the pressure of the nearest air is used, so that the skin can be coloured with it.
    flow = flow.astype(np.float32)
    where = ndimage.distance_transform_edt(kind > 0, return_distances=False, return_indices=True)
    flow[..., 3] = ndimage.gaussian_filter(flow[..., 3][tuple(where)], 0.6)
    return flow


def pack(
    flow: np.ndarray, kind: np.ndarray, path: Path, near: np.ndarray | None = None, near_kind: np.ndarray | None = None
):
    """Bytes for speed forwards, up and right (64 is the speed of the car) and pressure (24 is a coefficient of 1)."""
    flow = smooth(flow, kind)
    x, y, z = (
        np.arange(BOX[0][0], BOX[0][1] - 1e-6, -GRID),
        np.arange(0, BOX[1][1] + 1e-6, GRID),
        np.arange(0, BOX[2][1] + 1e-6, GRID),
    )
    at = np.stack(np.meshgrid((FRONT - x) / H - 0.5, y / H - 0.5, z / H - 0.5, indexing="ij"))
    out = np.stack([ndimage.map_coordinates(flow[..., k], at, order=1, mode="nearest") for k in range(4)], -1)
    if near is not None:  # the finer result where there is one, blended in over 15 cm
        near = smooth(near, near_kind)
        far, where = ndimage.distance_transform_edt(near_kind > 0, return_indices=True)
        thin = (far > 0) & (far < 3)  # the points 4 cm apart would otherwise miss the gap under the floor
        near[thin, :3] = near[tuple(where)][thin, :3]
        for k in range(4):
            near[..., k] = ndimage.gaussian_filter(near[..., k], 0.5)
        px, py, pz = np.meshgrid(x, y, z, indexing="ij")
        fine = np.stack(
            [
                ndimage.map_coordinates(
                    near[..., k],
                    [(NEAR_FRONT - px) / NEAR_H - 0.5, py / NEAR_H - 0.5, pz / NEAR_H - 0.5],
                    order=1,
                    mode="nearest",
                )
                for k in range(4)
            ],
            -1,
        )
        inside = np.minimum.reduce(
            [
                NEAR_FRONT - px,
                px - (NEAR_FRONT - NEAR_SIZE[0] * NEAR_H),
                NEAR_SIZE[1] * NEAR_H - py,
                NEAR_SIZE[2] * NEAR_H - pz,
            ]
        )
        share = np.clip(inside / 0.15 - 0.2, 0, 1)[..., None]
        out = out * (1 - share) + fine * share
    out[..., 0] *= -1  # the air moves backwards: x points forwards
    out = np.clip(np.round(out * [64, 64, 64, 24]), -127, 127).astype(np.int8)
    path.write_bytes(gzip.compress(out.transpose(2, 1, 0, 3).tobytes(), 9))
    print(path.name, out.shape, round(path.stat().st_size / 1000), "kB", flush=True)


def main():
    folder, only = Path(sys.argv[1]), sys.argv[2:]
    for mode, name in enumerate(["corner", "straight"]):
        if only and name not in only:
            continue
        kind = solid(folder / f"car{mode}.f32")
        print(name, "cells of the car", [(kind == k).sum() for k in (1, 2, 3)], flush=True)
        flow = run(kind, 4400, 2400, name)
        np.save(folder / f"flow_{name}.npy", flow.astype(np.float16))
        np.save(folder / f"kind_{name}.npy", kind)
        near, near_kind = closer(flow, folder / f"car{mode}.f32", f"{name}, near the road")
        np.save(folder / f"near_{name}.npy", near.astype(np.float16))
        np.save(folder / f"near_kind_{name}.npy", near_kind)
        pack(flow, kind, Path(__file__).parent.parent / "web" / "data" / f"air_{name}.bin", near, near_kind)


if __name__ == "__main__":
    main()
