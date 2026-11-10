import numpy as np
import pytest

from lidar_grids import Accumulator, build, load, missing_tiles, save, tile_bounds, tile_key


def test_tile_names():
    assert tile_key("PNOA_2024_MAD_436-4479_H30_NPC02.LAZ") == "436-4479"
    assert tile_bounds("436-4479") == (436000, 4478000, 437000, 4479000)
    with pytest.raises(ValueError):
        tile_key("random.laz")


def test_missing_tiles(tmp_path):
    (tmp_path / "PNOA_2024_MAD_436-4479_H30_NPC02.LAZ").write_bytes(b"")
    assert missing_tiles(tmp_path, ["436-4479", "437-4479"]) == ["437-4479"]


def test_roof_keeps_the_highest_point_and_ground_the_mean():
    acc = Accumulator(0, 0, 4, 4)
    x = np.array([0.5, 0.6, 0.7, 0.5, 1.0, 3.9, 9.0])
    y = np.array([3.5, 3.5, 3.5, 3.5, 3.0, 0.1, 9.0])
    z = np.array([10.0, 12.0, 11.0, 50.0, 1.0, 3.0, 99.0])
    cls = np.array([6, 6, 6, 1, 2, 2, 6])  # class 1 (unclassified) and points outside are ignored
    acc.add(x, y, z, cls)
    acc.add(np.array([1.5]), np.array([2.5]), np.array([2.0]), np.array([2]))
    grids = acc.finish()
    assert grids.roof.shape == (4, 4) and grids.ground.shape == (2, 2)
    assert grids.roof[0, 0] == 12.0
    assert np.isnan(grids.roof).sum() == 15
    assert grids.ground[0, 0] == pytest.approx(1.5)   # (1.0 + 2.0) / 2, both in the north-west 2 m cell
    assert grids.ground[1, 1] == pytest.approx(3.0)
    assert np.isnan(grids.ground[0, 1]) and np.isnan(grids.ground[1, 0])


def test_build_reads_a_small_laz_and_saves_and_loads(tmp_path):
    laspy = pytest.importorskip("laspy")
    las = laspy.create(point_format=6, file_version="1.4")
    las.header.offsets = [436000.0, 4478000.0, 0.0]
    las.header.scales = [0.01, 0.01, 0.01]
    las.x = np.array([436000.5, 436999.5, 436000.5])
    las.y = np.array([4478999.5, 4478000.5, 4478998.5])
    las.z = np.array([700.0, 650.0, 640.0])
    las.classification = np.array([6, 6, 2], dtype=np.uint8)
    path = tmp_path / "PNOA_2024_MAD_436-4479_H30_NPC02.LAZ"
    las.write(path)

    grids = build([path])
    assert grids.x0 == 436000 and grids.y1 == 4479000
    assert grids.roof.shape == (1000, 1000)
    assert grids.roof[0, 0] == pytest.approx(700.0)
    assert grids.roof[999, 999] == pytest.approx(650.0)
    assert grids.ground[0, 0] == pytest.approx(640.0)

    save(grids, tmp_path / "grid", ["436-4479"])
    again = load(tmp_path / "grid")
    assert again.x0 == grids.x0 and again.y1 == grids.y1
    assert np.array_equal(np.asarray(again.roof), grids.roof, equal_nan=True)


def test_other_files_in_the_tiles_folder_are_ignored(tmp_path):
    from lidar_grids import tile_files

    (tmp_path / "PNOA_2024_MAD_436-4479_H30_NPC02.LAZ").write_bytes(b"")
    (tmp_path / "notes.laz").write_bytes(b"")
    (tmp_path / "readme.txt").write_text("x")
    assert [p.name for p in tile_files(tmp_path)] == ["PNOA_2024_MAD_436-4479_H30_NPC02.LAZ"]


def test_build_without_output_folder_is_a_usage_error(tmp_path, capsys):
    from lidar_grids import main

    assert main(["build", str(tmp_path)]) == 2
