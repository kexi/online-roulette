# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5","scipy==1.16.3"]
# ///
"""Generate the people, clothes and equipment independently. No DCC runtime required."""

import numpy as np
from body import Body, card_point
from geometry import Mesh, curve, glb
from hair import bind_head_contact, build_hair
from head import INPUTS, build_head, checked
from head_visibility import bake_visibility
from menswear import lapel_microphone
from tailoring import outfit


def surface_depth(mesh, material, x, y):
    # Intersect a camera-facing ray with the finished lapel and take the outer fold.
    hits = []
    for attrs, triangles in mesh.parts[material]:
        a, b, c = np.moveaxis((attrs["POSITION"] + mesh.origin)[triangles], 1, 0)
        ab, ac = b - a, c - a
        dx, dy = x - a[:, 0], y - a[:, 1]
        det = ab[:, 0] * ac[:, 1] - ac[:, 0] * ab[:, 1]
        valid = np.abs(det) > 1e-11
        det = np.where(valid, det, 1)
        u = (dx * ac[:, 1] - dy * ac[:, 0]) / det
        v = (dy * ab[:, 0] - dx * ab[:, 1]) / det
        inside = valid & (u >= 0) & (v >= 0) & (u + v <= 1)
        hits.extend((a[:, 2] + u * ab[:, 2] + v * ac[:, 2])[inside])
    return max(hits)


def microphone(body, jacket):
    if not body.female:
        return lapel_microphone(body, jacket, surface_depth)
    mic = body.layer("Microphone")
    x = 0.066
    y = body.shoulder - 0.074
    lapel = "JacketF"
    z = surface_depth(jacket, lapel, x, y) + 0.0046
    pin = surface_depth(jacket, lapel, x - 0.009, y - 0.011)
    mic.tube([(x - 0.009, y - 0.011, pin - 0.001), (x - 0.009, y - 0.011, z)], 0.00155, "Clip")
    mic.ellipsoid((x, y, z), (0.0048, 0.0056, 0.005), "Mic", 18, 12)
    mic.tube([(x, y - 0.009, z), (x, y - 0.003, z)], [0.002, 0.003], "Clip")
    mic.box((x - 0.009, y - 0.011, z), (0.017, 0.0038, 0.0036), "Clip")
    path = curve(
        [
            (x, y - 0.004, z),
            (x - 0.005, y - 0.021, z + 0.003),
            (x - 0.016, y - 0.018, z + 0.003),
            (x - 0.017, y - 0.011, z),
        ],
        21,
    )
    mic.tube(path, 0.00086, "Mic", 8)
    return mic


def equipment(body, polo):
    band = Mesh("AD_Headset", body.joint)
    a = np.linspace(0, np.pi, 49)
    band.tube(
        np.stack([0.093 * np.cos(a), 1.586 + 0.124 * np.sin(a), np.full_like(a, 0.103)], axis=1),
        0.006,
        "Headset",
        12,
        1.65,
    )
    band.ellipsoid((-0.094, 1.589, 0.103), (0.006, 0.015, 0.017), "Headset")
    band.ellipsoid((0.100, 1.558, 0.108), (0.011, 0.038, 0.029), "Headset")
    band.ellipsoid((0.110, 1.558, 0.108), (0.008, 0.026, 0.022), "Radio")
    boom = Mesh("AD_Microphone", body.joint)
    boom.tube(
        curve([(0.102, 1.545, 0.127), (0.103, 1.524, 0.183), (0.069, 1.512, 0.227), (0.032, 1.510, 0.236)], 26),
        0.0026,
        "Headset",
    )
    boom.ellipsoid((0.027, 1.510, 0.238), (0.013, 0.006, 0.007), "Mic")
    badge = body.layer("Pass")
    for side in [-1, 1]:
        path = curve(
            [
                (side * 0.043, 1.418, 0.132),
                (side * 0.075, 1.335, 0.188),
                (side * 0.063, 1.248, 0.205),
                (side * 0.015, 1.163, 0.204),
            ],
            28,
        )
        # Keep the strap on the finished knit even over the shoulder seam.
        for p in path:
            if body.shoulder - 0.23 < p[1] < body.shoulder + 0.011:
                p[2] = max(p[2], surface_depth(polo, "StaffShirt", p[0], p[1]) + 0.003)
        # Bridge abrupt height changes at the collar without letting the
        # ribbon dip underneath the measured shirt surface.
        for _ in range(12):
            path[1:-1, 2] = np.maximum(path[1:-1, 2], 0.5 * (path[2:, 2] + path[:-2, 2]))
        badge.tube(path, 0.005, "Lanyard", 10, 0.36)
    badge.box((0, 1.134, 0.207), (0.063, 0.09, 0.004), "PassCard")
    badge.box((0, 1.163, 0.210), (0.056, 0.014, 0.001), "Lanyard")
    badge.box((-0.015, 1.132, 0.210), (0.018, 0.025, 0.001), "Lanyard")
    for j in range(3):
        badge.box((0.012, 1.143 - j * 0.011, 0.210), (0.026, 0.003, 0.001), "Headset")
    radio = body.layer("Radio")
    radio.box((-0.172, 0.967, -0.043), (0.062, 0.105, 0.04), "Radio")
    radio.tube([(-0.187, 1.011, -0.042), (-0.195, 1.069, -0.045)], 0.004, "Radio")
    radio.box((-0.155, 0.972, -0.019), (0.025, 0.054, 0.036), "Clip")
    cable = curve(
        [
            (-0.163, 1.01, -0.05),
            (-0.133, 1.058, -0.04),
            (-0.114, 1.17, -0.018),
            (-0.074, 1.32, 0.003),
            (-0.052, 1.365, 0.035),
            (-0.041, 1.395, 0.063),
        ],
        40,
    )
    radio.tube(cable, 0.0016, "Headset")
    band.tube(
        curve(
            [(-0.043, 1.394, 0.062), (-0.052, 1.46, 0.05), (-0.077, 1.523, 0.082), (-0.085, 1.589, 0.103)], 32
        ),
        0.0016,
        "Headset",
    )
    return band, boom, badge, radio


def cue():
    origin = (0, 1.32, 0.42)
    card = Mesh("CueCard", origin)
    card.box((0, 0, -0.011), (0.406, 0.306, 0.006), "CueCover", card_point)
    card.box((0, 0, -0.003), (0.4, 0.3, 0.007), "CuePaper", card_point)
    for cx in np.linspace(-0.182, 0.182, 14):
        points = [
            card_point((cx, 0.145 + 0.013 * np.sin(a), -0.005 + 0.014 * np.cos(a)))
            for a in np.linspace(0, np.pi * 2, 33)
        ]
        card.tube(points, 0.0016, "CueSpiral", 8)
    page = Mesh("CueCardPage", origin)
    uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
    page.add(
        [card_point((x, y, 0.0015)) for x, y in (uv - 0.5) * [0.4, 0.3]], [[0, 1, 2], [0, 2, 3]], "CuePage", uv
    )
    return card, page


def main():
    for name in INPUTS:
        checked(name, download=True)
    anchors, crew, clothes, gear = [], [], [], []
    for role in ["AnchorM", "AnchorF", "AD"]:
        form = Body(role)
        head, ears = build_head(role, form.joint, form.eye, form.neck)
        cap, hairs = build_hair(role, form.joint, form.eye, head)
        bind_head_contact(head, cap, hairs)
        if form.female:
            bake_visibility(head, cap)
        people = crew if form.crew else anchors
        people.extend([form.mesh, head, cap, hairs])
        garments, jacket = outfit(form)
        clothes.extend(garments)
        if form.crew:
            gear.extend(equipment(form, jacket))
            gear.extend(cue())
        else:
            gear.append(microphone(form, jacket))
        if form.female:
            jewelry = Mesh("AnchorF_Jewelry", location=form.joint)
            for side in [-1, 1]:
                lobe = ears[ears[:, 0] * side > 0]
                target = [0.075 * side, lobe[:, 1].min() + 0.0015, 0.012]
                index = np.argmin(np.linalg.norm(lobe - target, axis=1))
                jewelry.ellipsoid(
                    lobe[index] + [0.001 * side, -0.001, 0.002], (0.0034, 0.0045, 0.0035), "Gold", 16, 10
                )
            gear.append(jewelry)
    glb("news-anchors.glb", anchors)
    glb("news-ad.glb", crew)
    glb("news-wardrobe.glb", clothes)
    glb("news-equipment.glb", gear)


if __name__ == "__main__":
    main()
