"""PNOA LiDAR tiles turned into two height grids, so no point cloud has to stay in memory.

- roof: highest building-class point (class 6) per 1 m cell, NaN where there is none
- ground: mean ground-class point (class 2) per 2 m cell, NaN where there is none

Both in ETRS89 / UTM 30N (EPSG:25830), the tiles' own system. Tile names carry their
north-west corner in km: PNOA_2024_MAD_436-4479_H30_NPC02.LAZ covers x 436-437 km and
y 4478-4479 km.

Usage:
    python3 tools/heights/lidar_grids.py check data/lidar/pnoa-2024
    python3 tools/heights/lidar_grids.py build data/lidar/pnoa-2024 data/heights/grid
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ROOF_CLASS, GROUND_CLASS = 6, 2
ROOF_RES, GROUND_RES = 1.0, 2.0
TILE_M = 1000
CRS = "EPSG:25830"
_TILE = re.compile(r"_(\d{3})-(\d{4})_")
TILE_LIST = Path(__file__).with_name("tiles-m30.txt")


def tile_key(name: str) -> str:
    """'436-4479' from a tile file name."""
    match = _TILE.search(name)
    if not match:
        raise ValueError(f"not a PNOA tile name: {name}")
    return f"{match.group(1)}-{match.group(2)}"


def tile_bounds(key: str) -> tuple[int, int, int, int]:
    """(x0, y0, x1, y1) in metres of a tile key such as '436-4479' (named after its north edge)."""
    x_km, y_km = (int(v) for v in key.split("-"))
    return x_km * TILE_M, (y_km - 1) * TILE_M, (x_km + 1) * TILE_M, y_km * TILE_M


def expected_tiles(path: Path = TILE_LIST) -> list[str]:
    return [line.strip() for line in path.read_text().splitlines() if line.strip() and not line.startswith("#")]


def tile_files(folder: Path) -> list[Path]:
    """LAZ files in the folder named like PNOA tiles; any other file is ignored."""
    return sorted(p for p in Path(folder).iterdir() if p.suffix.lower() == ".laz" and _TILE.search(p.name))


def missing_tiles(folder: Path, expected: list[str]) -> list[str]:
    present = {tile_key(p.name) for p in tile_files(folder)}
    return [key for key in expected if key not in present]


@dataclass
class Grids:
    roof: np.ndarray    # float32, rows from north to south
    ground: np.ndarray  # float32
    x0: float           # west edge, metres
    y1: float           # north edge, metres
    roof_res: float = ROOF_RES
    ground_res: float = GROUND_RES


class Accumulator:
    """Adds points tile by tile; `finish` gives the grids."""

    def __init__(self, x0: float, y0: float, x1: float, y1: float):
        self.x0, self.y1 = x0, y1
        rows, cols = int(round((y1 - y0) / ROOF_RES)), int(round((x1 - x0) / ROOF_RES))
        self.roof = np.full((rows, cols), np.nan, dtype=np.float32)
        g_rows, g_cols = int(round((y1 - y0) / GROUND_RES)), int(round((x1 - x0) / GROUND_RES))
        self.ground_sum = np.zeros((g_rows, g_cols), dtype=np.float64)
        self.ground_n = np.zeros((g_rows, g_cols), dtype=np.int32)

    def _cells(self, x, y, res, shape):
        row = np.floor((self.y1 - y) / res).astype(np.int64)
        col = np.floor((x - self.x0) / res).astype(np.int64)
        ok = (row >= 0) & (row < shape[0]) & (col >= 0) & (col < shape[1])  # points outside are dropped
        return row[ok] * shape[1] + col[ok], ok

    def add(self, x: np.ndarray, y: np.ndarray, z: np.ndarray, cls: np.ndarray) -> None:
        roof = cls == ROOF_CLASS
        flat, ok = self._cells(x[roof], y[roof], ROOF_RES, self.roof.shape)
        if flat.size:
            zz = z[roof][ok].astype(np.float32)
            order = np.lexsort((zz, flat))  # within each cell, the last one is the highest
            last = np.r_[flat[order][1:] != flat[order][:-1], True]
            cells, top = flat[order][last], zz[order][last]
            values = self.roof.ravel()
            values[cells] = np.fmax(values[cells], top)
        ground = cls == GROUND_CLASS
        flat, ok = self._cells(x[ground], y[ground], GROUND_RES, self.ground_sum.shape)
        if flat.size:
            np.add.at(self.ground_sum.ravel(), flat, z[ground][ok])
            np.add.at(self.ground_n.ravel(), flat, 1)

    def finish(self) -> Grids:
        ground = np.where(self.ground_n > 0, self.ground_sum / np.maximum(self.ground_n, 1), np.nan)
        return Grids(self.roof, ground.astype(np.float32), self.x0, self.y1)


def read_tile(path: Path):
    """x, y, z and classification of a LAS/LAZ file (laspy with the lazrs backend)."""
    import laspy

    las = laspy.read(path)
    return np.asarray(las.x), np.asarray(las.y), np.asarray(las.z), np.asarray(las.classification)


def build(files: list[Path]) -> Grids:
    bounds = [tile_bounds(tile_key(f.name)) for f in files]
    acc = Accumulator(min(b[0] for b in bounds), min(b[1] for b in bounds),
                      max(b[2] for b in bounds), max(b[3] for b in bounds))
    for i, path in enumerate(files, 1):
        acc.add(*read_tile(path))
        print(f"{i}/{len(files)} {path.name}", flush=True)
    return acc.finish()


def save(grids: Grids, folder: Path, tiles: list[str]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    np.save(folder / "roof_1m.npy", grids.roof)
    np.save(folder / "ground_2m.npy", grids.ground)
    (folder / "grid.json").write_text(json.dumps({
        "x0": grids.x0, "y1": grids.y1, "roof_res": grids.roof_res, "ground_res": grids.ground_res,
        "crs": CRS, "tiles": sorted(tiles)}, indent=1))


def load(folder: Path) -> Grids:
    meta = json.loads((folder / "grid.json").read_text())
    return Grids(np.load(folder / "roof_1m.npy", mmap_mode="r"), np.load(folder / "ground_2m.npy", mmap_mode="r"),
                 meta["x0"], meta["y1"], meta["roof_res"], meta["ground_res"])


def main(argv: list[str]) -> int:
    if (len(argv) == 2 and argv[0] == "check") or (len(argv) == 3 and argv[0] == "build"):
        folder = Path(argv[1])
        missing = missing_tiles(folder, expected_tiles())
        if missing:
            print(f"Missing {len(missing)} tiles in {folder}: {', '.join(missing)}")
            return 1
        print(f"All {len(expected_tiles())} tiles are in {folder}")
        if argv[0] == "build":
            files = tile_files(folder)
            save(build(files), Path(argv[2]), [tile_key(f.name) for f in files])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
