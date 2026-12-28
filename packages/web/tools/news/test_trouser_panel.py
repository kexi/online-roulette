"""Selective trouser tessellation must leave a single continuous surface."""

import numpy as np
from figure import stitched_panel


def test_all_shared_edge_splits_preserve_area_and_winding():
    points = np.array([[0, 0], [2, 0], [2, 2], [0, 2], [1, 0], [2, 1], [1, 1], [1, 2], [0, 1]], dtype=float)
    coarse = np.array([[0, 1, 2], [0, 2, 3]])
    midpoints = np.array([[4, 5, 6], [6, 7, 8]])
    for mask in range(32):
        # 共有辺と外周4辺の全組合せで、選択した頂点だけに同じ向きの面が張られる。
        keep = np.ones(9, dtype=bool)
        keep[4:] = mask & (1 << np.arange(5))
        faces = stitched_panel(coarse, midpoints, keep, points)
        np.testing.assert_array_equal(np.unique(faces), np.flatnonzero(keep))
        a, b, c = points[faces].transpose(1, 0, 2)
        area = np.linalg.det(np.stack([b - a, c - a], axis=1)) / 2
        assert np.all(area > 0)
        np.testing.assert_allclose(area.sum(), 4)
        # 内側の辺は必ず逆向きの相手を持つ。T字の継ぎ目は膝を曲げたときに裂ける。
        edges = np.stack([faces, np.roll(faces, -1, axis=1)], axis=2).reshape(-1, 2)
        directed = set(map(tuple, edges))
        for start, end in directed:
            middle = (points[start] + points[end]) / 2
            inside = np.all((middle > 0) & (middle < 2))
            if inside:
                assert (end, start) in directed
