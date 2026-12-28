"""The reduced last keeps the shoe silhouette and separate stitched details."""

from types import SimpleNamespace

import numpy as np
import pytest

from footwear import profile_rows, shoe
from geometry import Mesh


def test_straight_runs_leave_the_turn_of_every_track_intact():
    # 曲がる断面が列ごとにずれても、同じ断面で両方の曲がり角を保つ。
    length = np.linspace(0, 1, 101)
    points = np.zeros((len(length), 2, 3))
    points[:, :, 2] = length[:, None]
    points[:, 0, 0] = np.minimum(length, 0.23)
    points[:, 1, 1] = np.maximum(length, 0.78)
    np.testing.assert_array_equal(profile_rows(points, 0.0001), [0, 23, 78, 100])


@pytest.mark.parametrize(
    "role,sole,upper,laces,limit",
    [
        ("AnchorM", "Outsole", "Shoes", 5, 15000),
        ("AnchorF", "Outsole", "Shoes", 0, 12000),
        ("AD", "Rubber", "Sneakers", 6, 6500),
    ],
)
def test_reduced_shoes_keep_ground_contact_and_stitching(role, sole, upper, laces, limit):
    # 片足の描画量と、底・甲・縁・紐の独立した形状を保証する。
    body = SimpleNamespace(origin=(0, 0, 0), female=role == "AnchorF", crew=role == "AD")
    lower = Mesh("Bottoms")
    shoe(body, lower, np.array([0.1, 0.08, 0]))
    assert lower.parts[upper] and lower.parts["Welt"]
    assert len(lower.parts.get("Lace", [])) == laces
    assert min(part["POSITION"][:, 1].min() for part, _ in lower.parts[sole]) == pytest.approx(0)
    total = 0
    for parts in lower.parts.values():
        for data, faces in parts:
            total += len(faces)
            assert np.isfinite(data["POSITION"]).all()
            np.testing.assert_allclose(np.linalg.norm(data["NORMAL"], axis=1), 1)
    assert total <= limit
