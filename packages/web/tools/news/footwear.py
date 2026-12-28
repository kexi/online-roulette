"""Shape lasts around the ankle pivot. Local dimensions are in metres."""

import numpy as np
from scipy.interpolate import PchipInterpolator

from geometry import curve, grid, normals


def profile_rows(points, tolerance):
    """Keep a whole cross section if any of its tracks veers off the chord."""
    keep = {0, len(points) - 1}
    intervals = [(0, len(points) - 1)]
    while intervals:
        a, b = intervals.pop()
        consecutive = b <= a + 1
        if consecutive:
            continue
        edge = points[b] - points[a]
        span = np.sum(edge**2, axis=1)
        delta = points[a + 1 : b] - points[a]
        t = np.clip(np.sum(delta * edge, axis=2) / np.maximum(span, 1e-20), 0, 1)
        error = np.sum((delta - edge * t[:, :, None]) ** 2, axis=2).max(axis=1)
        i = error.argmax()
        straight = error[i] <= tolerance**2
        if straight:
            continue
        mid = a + 1 + i
        keep.add(mid)
        intervals.extend([(a, mid), (mid, b)])
    return np.array(sorted(keep))


def fit_last(mesh, panel, material, tolerance, closed=False):
    # Simplify whole rings, not isolated triangles. Adjacent stations still
    # share the same side edges at the toe, the heel and the bound opening.
    rows, columns = panel.shape[:2]
    along = profile_rows(panel, tolerance)
    tracks = panel.transpose(1, 0, 2)
    if closed:
        across = profile_rows(np.concatenate([tracks, tracks[:1]]), tolerance)[:-1]
    else:
        across = profile_rows(tracks, tolerance)
    ids = (along[:, None] * columns + across).ravel()
    points = panel.reshape(-1, 3)
    # Preserve the original normals. Long flat runs must not pull the
    # highlight away from the rounded edge of a three-millimetre welt.
    shading = normals(points, grid(rows, columns, closed))
    faces = grid(len(along), len(across), closed)
    selected = points[ids]
    a, b, c = selected[faces].transpose(1, 0, 2)
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    mesh.add(selected, faces[area > 1e-14], material, normal=shading[ids])


def shoe(body, lower, ankle):
    if body.crew:
        sneaker(body, lower, ankle)
        return
    x, _, z = ankle
    floor = body.origin[1]
    pump = body.female
    side = np.sign(x)
    # Stations from the back of the heel to the toe. Each gives a half width,
    # outsole height and upper height. The waist of the shoe clears the floor.
    samples = np.array(
        [
            [-0.069, 0.002, 0.041, 0.107],
            [-0.058, 0.026, 0.039, 0.113],
            [-0.034, 0.031, 0.038, 0.103],
            [0.014, 0.032, 0.031, 0.085],
            [0.062, 0.035, 0.012, 0.073],
            [0.105, 0.042, 0.006, 0.053],
            [0.134, 0.041, 0.006, 0.046],
            [0.162, 0.031, 0.008, 0.040],
            [0.184, 0.016, 0.012, 0.031],
            [0.190, 0.001, 0.015, 0.025],
        ]
        if pump
        else [
            [-0.074, 0.003, 0.026, 0.089],
            [-0.066, 0.026, 0.026, 0.093],
            [-0.039, 0.037, 0.025, 0.084],
            [0.009, 0.039, 0.022, 0.106],
            [0.044, 0.041, 0.017, 0.111],
            [0.082, 0.046, 0.011, 0.082],
            [0.122, 0.051, 0.010, 0.053],
            [0.151, 0.05, 0.010, 0.043],
            [0.184, 0.04, 0.013, 0.037],
            [0.204, 0.023, 0.018, 0.034],
            [0.214, 0.002, 0.022, 0.029],
        ]
    )
    last = PchipInterpolator(samples[:, 0], samples[:, 1:])
    length = np.linspace(samples[0, 0], samples[-1, 0], 87)
    width, rise, upper = last(length).T
    if pump:
        arch = np.clip((0.108 - length) / 0.13, 0, 1)
        length *= np.interp(length, [-0.069, 0, 0.19], [0.871, 0.80, 0.749])
        rise += 0.026 * arch
        # Only the tip of the sole turns up. A full toe spring projects
        # as an inverted V when the camera looks directly at both feet.
        rise -= 0.005 * np.clip((length - 0.101) / 0.041, 0, 1) ** 2
        upper += 0.019 * arch - 0.009 * np.exp(-(((length - 0.087) / 0.041) ** 2))
        # A vertical cut at the heel leaves a fine open slit in the rear
        # view. Round the last into a single centre line at both ends.
        upper -= 0.012 * np.exp(-(((length + 0.060) / 0.014) ** 2))
        upper += 0.003 * np.exp(-(((length - 0.113) / 0.024) ** 2))
        width *= 0.93
    center = x - side * 0.005 * np.exp(-(((length - 0.153) / 0.047) ** 2))
    phi = np.linspace(-np.pi, np.pi, 48, endpoint=False)
    cross = np.sin(phi)
    # The stitched welt protrudes slightly beyond the leather.
    flare = 0.00045 if pump else 0.0035

    def band(a, b, w, material):
        xx = center[:, None] + w[:, None] * np.sign(cross) * np.abs(cross) ** 0.43
        level = 0.5 + 0.5 * np.sign(np.cos(phi)) * np.abs(np.cos(phi)) ** 0.25
        yy = a[:, None] + (b - a)[:, None] * level
        shell = np.stack((xx, floor + yy, z + np.broadcast_to(length[:, None], xx.shape)), axis=2)
        shell[[0, -1], :, :] = shell[[0, -1]].mean(axis=1, keepdims=True)
        fit_last(lower, shell, material, 0.00012, True)

    bottom = np.maximum(0, rise - (0.006 if pump else 0.010))
    band(bottom, rise, width + flare, "Outsole")
    band(rise - 0.001, rise + 0.002, width + flare * 0.84, "Welt")
    # The heel is a separate block, narrower towards the heel lift.
    t = np.linspace(0, 1, 8)[:, None]
    heel_y = 0.064 if pump else 0.025
    heel_z = -0.042 if pump else -0.031
    hx, hz = (0.016, 0.014) if pump else (0.033, 0.031)
    exponent = 0.51 if pump else 0.62
    taper = (0.305 + 1.18 * t**3) if pump else (0.89 + 0.1 * t)
    heel = np.stack(
        np.broadcast_arrays(
            x + hx * taper * np.sign(cross) * np.abs(cross) ** exponent,
            floor + t * heel_y,
            z + heel_z + hz * taper * np.sign(np.cos(phi)) * np.abs(np.cos(phi)) ** exponent,
        ),
        axis=2,
    )
    cap = np.broadcast_to(heel[0].mean(axis=0), (1, len(phi), 3))
    fit_last(lower, np.concatenate([cap, heel]), "Shoes" if pump else "Outsole", 0.00014, True)
    # Cut the opening into the top, leaving a visible bound edge on both sides.
    start, end = (-0.055, 0.103) if pump else (-0.058, 0.025)
    opening = np.sqrt(np.maximum(0, 1 - ((2 * length - end - start) / (end - start)) ** 2))
    gap = np.arcsin(np.clip((0.031 if pump else 0.027) * opening / width, 0, 0.95))
    angle = gap[:, None] + np.linspace(0, 1, 49) * (2 * np.pi - 2 * gap[:, None])
    above = np.cos(angle)
    height = 0.5 + 0.5 * np.sign(above) * np.abs(above) ** 0.79
    if pump:
        # A symmetric oval would touch the sole only along its centre.
        # The leather wraps over the edge of the last and under the insole.
        height = np.where(above < 0, 0.5 * (1 - np.abs(above) ** 0.11), height)
    leather = np.stack(
        np.broadcast_arrays(
            center[:, None] + width[:, None] * np.sin(angle),
            floor + rise[:, None] + height * (upper - rise)[:, None],
            z + length[:, None],
        ),
        axis=2,
    )
    leather[:, :, 1] -= (
        0.00055
        * np.sin(560 * length[:, None] + np.sin(angle * 2))
        * height**4
        * np.exp(-(((length[:, None] - 0.114) / 0.015) ** 2))
    )
    if pump:
        leather[[0, -1], :, 0] = center[[0, -1], None]
        leather[:, :, 1] -= 0.0022 * (1 - height) ** 4
        # Keep the back seam on the inside of the rounded heel counter.
        radius = np.exp(-(((length + 0.060) / 0.018) ** 2))[:, None]
        leather[:, :, 2] += radius * (0.014 * (height - 0.46) ** 2 - 0.002)
    upper_panel = leather
    if not pump:
        # The rounded last still has a non-zero width at each end. Join
        # the open cross sections so the floor cannot show through the calfskin.
        centers = leather[[0, -1], :-1].mean(axis=1)
        centers[:, 2] += [-0.0012, 0.00085]
        ends = np.broadcast_to(centers[:, None], (2, leather.shape[1], 3))
        upper_panel = np.concatenate([ends[:1], leather, ends[1:]])
    fit_last(lower, upper_panel, "Shoes", 0.00014)

    def at(value):
        return int(np.argmin(np.abs(length - value)))

    first, last_row = at(start), at(end)
    lips = leather[first : last_row + 1][:, [0, -1]]
    lower.tube(np.concatenate((lips[:, 0], lips[::-1, 1], lips[:1, 0])), 0.0014, "Welt", 7)
    # Stocking or sock visible through the opening, fitted to the instep.
    u = np.linspace(0, 1, 18)[None, :, None]
    lining = lips[:, 0, None, :] * (1 - u) + lips[:, 1, None, :] * u
    # The pump already contains the continuous scanned instep. Keep the lining
    # below it or the two surfaces meet in a sharp, upright ring at the ankle.
    crown = -0.011 if pump else 0.004
    lining[:, :, 1] += crown * np.sin(u[0, :, 0] * np.pi) - 0.0015
    fit_last(lower, lining, "Hosiery", 0.000105)
    if pump:
        return
    # Cap-toe double seam, side panels, closed facings and five pairs of eyelets.
    for row in [at(0.143), at(0.146)]:
        lower.tube(np.concatenate((leather[row, -13:], leather[row, :14])), 0.00063, "Welt", 6)
    for sign in (-1, 1):
        points = [
            (x + sign * w, floor + h, z + s)
            for w, h, s in [
                (0.037, 0.026, 0.008),
                (0.039, 0.049, 0.024),
                (0.037, 0.067, 0.056),
                (0.033, 0.071, 0.080),
                (0.012, 0.082, 0.082),
            ]
        ]
        lower.tube(curve(points, 24), 0.00085, "Welt", 6)
        lower.tube([leather[at(s), 3 * sign] for s in np.linspace(0.025, 0.084, 17)], 0.00085, "Welt", 6)
    for depth in np.linspace(0.027, 0.075, 5):
        row = at(depth)
        ends = leather[row, [2, -3]]
        mid = ends.mean(0)
        mid[1] = floor + upper[row] + 0.0023
        for point in ends:
            lower.ellipsoid(point, (0.0023, 0.0014, 0.0023), "Outsole", 10, 6)
        lower.tube(curve([ends[0], mid, ends[1]], 9), 0.0012, "Lace", 7)


def sneaker(body, lower, ankle):
    # Toe box, vamp, heel counter and sole have different radii and heights.
    material = "Sneakers"
    x, _, z = ankle
    floor = 0
    length = np.linspace(-0.065, 0.181, 49)
    profile = PchipInterpolator(
        [-0.065, -0.05, -0.022, 0.019, 0.072, 0.119, 0.16, 0.181],
        [
            [0.003, 0.07],
            [0.033, 0.102],
            [0.042, 0.116],
            [0.044, 0.125],
            [0.043, 0.088],
            [0.049, 0.059],
            [0.041, 0.042],
            [0.003, 0.024],
        ],
    )(length)
    angle = np.linspace(0, np.pi * 2, 36, endpoint=False)
    height = 0.5 + 0.5 * np.sign(-np.cos(angle)) * np.abs(np.cos(angle)) ** 0.47
    for base, top in [(floor, floor + 0.015), (floor + 0.014, floor + profile[:, 1, None])]:
        v = np.stack(
            np.broadcast_arrays(
                x + profile[:, 0, None] * np.sign(np.sin(angle)) * np.abs(np.sin(angle)) ** 0.58,
                base + (top - base) * height,
                z + length[:, None],
            ),
            axis=-1,
        )
        # Turn both ends into a rounded toe and heel and keep the sole flat.
        mid = v.mean(1)
        ends = np.stack([np.broadcast_to(center, (1, len(angle), 3)) for center in [mid[0], mid[-1]]])
        sole = np.isscalar(top)
        fit_last(
            lower,
            np.concatenate([ends[0], v, ends[1]]),
            "Rubber" if sole else material,
            0.000105 if sole else 0.00018,
            True,
        )
        if not sole:
            for row in [8, 33]:
                lower.tube(v[row, 6:31], 0.001, "Welt", 7)
            for sign in [-1, 1]:
                points = [v[row, 18 + sign * 6] for row in [16, 20, 23, 27]]
                lower.tube(points, 0.00135, "Welt", 7)
    for depth in np.linspace(0.035, 0.102, 6):
        h = np.interp(depth, length, profile[:, 1])
        lower.tube(
            curve(
                [
                    (x - 0.025, floor + h - 0.006, z + depth - 0.005),
                    (x, floor + h + 0.003, z + depth),
                    (x + 0.025, floor + h - 0.006, z + depth + 0.005),
                ],
                8,
            ),
            0.0021,
            "Lace",
            8,
        )
