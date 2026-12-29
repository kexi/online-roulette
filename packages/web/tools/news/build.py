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
from headset import equipment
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
    # The radio mic moves between two outfits in the fitting room. Store the
    # rest point here so the on-air blouse does not require a second jacket.
    clip = np.concatenate([group["POSITION"] for group, _ in mic.parts["Clip"]])
    center = (clip.min(0) + clip.max(0)) * 0.5
    front = np.concatenate([group["POSITION"] for group, _ in jacket.parts[lapel]])
    mic.extras["lapelPoint"] = front[np.argmin(np.linalg.norm(front - center, axis=1))].tolist()
    return mic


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
    anchors, crew, clothes, gear, fitting = [], [], [], [], []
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
        # Fit the sleeve under the jacket before separating it. The fitting room
        # can remove the jacket, while neither broadcast camera can see through it.
        for garment in garments:
            if form.crew:
                crew.append(garment)
                continue
            if garment.name in {"AnchorF_Blouse", "AnchorF_Jacket"}:
                fitting.append(garment)
                continue
            if "ShirtSleeve" in garment.parts:
                sleeves = form.layer("ShirtSleeves")
                sleeves.parts["ShirtSleeve"] = garment.parts.pop("ShirtSleeve")
                fitting.append(sleeves)
            clothes.append(garment)
        if form.crew:
            gear.extend(equipment(form, jacket, head, cap, surface_depth))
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
    glb("news-fitting.glb", fitting)
    glb("news-equipment.glb", gear)


if __name__ == "__main__":
    main()
