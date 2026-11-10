import math

import pytest
from shapely.geometry import Point, Polygon

from m30_outline import outline


def ring_points(radius_deg, centre=(-3.6925, 40.4255), n=2000, gap=None):
    cx, cy = centre
    k = math.cos(math.radians(cy))
    points = []
    for i in range(n):
        a = 2 * math.pi * i / n - math.pi
        if gap and gap[0] <= a <= gap[1]:
            continue
        points.append((cx + radius_deg * math.cos(a) / k, cy + radius_deg * math.sin(a)))
    return points


def test_circle_gives_a_closed_ring_of_that_radius():
    ring = outline(ring_points(0.03))
    assert ring[0] == ring[-1]
    polygon = Polygon(ring)
    assert polygon.is_valid
    assert polygon.contains(Point(-3.6925, 40.4255))
    assert polygon.area == pytest.approx(math.pi * 0.03 ** 2 / math.cos(math.radians(40.4255)), rel=0.01)


def test_sectors_without_points_are_filled_from_their_neighbours():
    ring = outline(ring_points(0.03, gap=(0.0, 0.3)))
    assert Polygon(ring).is_valid
    assert len(ring) == 241


def test_no_points_is_an_error():
    with pytest.raises(ValueError):
        outline([])


def test_very_few_points_still_give_an_outline():
    ring = outline([(-3.66, 40.4255), (-3.6925, 40.45)])   # used to hang
    assert len(ring) == 241 and Polygon(ring).is_valid


def test_one_sided_gap_takes_the_nearest_sector_on_each_side():
    ring = outline(ring_points(0.03, gap=(-3.2, -2.0)))
    assert Polygon(ring).is_valid
