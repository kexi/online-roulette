"""Pose the GNM Body hand regions with their own joint centers and skin weights."""

from functools import lru_cache

import numpy as np
from geometry import normals, unit
from head import checked
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation


@lru_cache(maxsize=2)
def hand_template(side):
    with np.load(checked("body.npz"), allow_pickle=False) as body:
        names = list(body["joint_names"])
        prefix = "left" if side > 0 else "right"
        wrist = names.index(prefix + "_hand")
        joints = body["template_joint_positions"] * [side, 1, 1]
        fingers = ["thumb", "index", "middle", "ring", "pinky"]
        chains = [[names.index(f"{prefix}_hand_{finger}_{n}") for n in range(1, 4)] for finger in fingers]
        forward = unit(joints[chains[2][1]] - joints[chains[2][0]])
        across = joints[chains[1][0]] - joints[chains[4][0]]
        dorsal = unit(np.cross(across, forward))
        frame = np.array([forward, np.cross(forward, dorsal), dorsal])
        # Keep the end of the forearm inside the cuff, even when the wrist bends.
        groups = dict(zip(body["vertex_group_names"], body["vertex_groups"]))
        local = (body["template_vertex_positions"] * [side, 1, 1] - joints[wrist]) @ frame.T
        region = (groups[prefix + "_hand"] > 0) | ((groups[prefix + "_forearm"] > 0) & (local[:, 0] > -0.064))
        triangles = body["triangles"]
        triangles = triangles[region[triangles].all(1)]
        selected, faces = np.unique(triangles, return_inverse=True)
        return (
            selected,
            local[selected],
            faces.reshape(-1, 3),
            chains,
            (joints - joints[wrist]) @ frame.T,
            body["skinning_weights"][:, selected],
        )


def pose_hand(side, wrist, forward, across, *, grip=False, scale=1):
    indices, vertices, faces, chains, joints, weights = hand_template(side)
    positions = vertices.copy()
    masks = np.zeros((len(vertices), 2))
    back_hand = side > 0
    # Finite phalanges and the rest-pose dorsal axis are shared by both hands.
    # Calculating these masks before articulation keeps the nails on the fingers.
    for chain in chains[1:]:
        distal = weights[chain[-1]] > 0.4
        part = vertices[distal]
        end, start = part.max(0), part.min(0)
        nail = (part - (end + start) / 2) / (end - start)
        inside = ((nail[:, 0] - 0.135) / 0.31) ** 2 + (nail[:, 1] / 0.34) ** 2
        masks[distal, 0] = np.clip((1.24 - inside) * 3, 0, 1) * np.clip(nail[:, 2] * 5, 0, 1)
        for joint in chain:
            radius = np.linalg.norm(vertices - joints[joint], axis=1)
            masks[:, 1] += np.exp(-((radius / 0.014) ** 2))
    masks[:, 1] = np.clip(masks[:, 1], 0, 1)
    # Relative joint rotations accumulate down each finger. Skin weights avoid
    # a hard hinge at the knuckles. The thumbs stay behind the cue card.
    pivots = []
    rotations = []
    for finger, chain in enumerate(chains):
        curl = (22 + finger, 27, 17) if back_hand else (8 + 3 * finger, 16, 12)
        if grip:
            curl = (44 + 2 * finger, 33 + 3 * finger, 18 + finger * 2)
        if finger == 0:
            curl = (40, 0, 0) if grip else (-6, 2, 0) if back_hand else (-16, -4, 0)
        rotation = np.eye(3)
        offset = np.zeros(3)
        for joint, angle in zip(chain, curl):
            pivot = joints[joint]
            rotated = rotation @ pivot + offset
            pivots.append(rotated)
            # Adduct the resting fingers around the base of each phalanx.
            if joint == chain[0]:
                angle_z = ([0, -3, -0.8, 1, 4] if grip else [-15, -6.5, -2, 2.5, 8])[finger]
                c, s = np.cos(np.radians(angle_z)), np.sin(np.radians(angle_z))
                rotation = rotation @ [[c, -s, 0], [s, c, 0], [0, 0, 1]]
            c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
            rotation = rotation @ [[c, 0, s], [0, 1, 0], [-s, 0, c]]
            rotations.append(rotation)
            offset = rotated - rotation @ pivot
            delta = vertices @ rotation.T + offset - vertices
            positions += weights[joint, :, None] * delta
    direction = unit(np.array(forward))
    back = unit(np.cross(across, direction))
    basis = np.array([direction, np.cross(direction, back), back])
    points = positions @ basis * [side * scale, scale, scale] + wrist
    # Approximate the occlusion in the grooves between fingers with neighbouring
    # vertices inside the outward hemisphere, in posed coordinates.
    n = normals(points, faces)
    distances, others = cKDTree(points).query(points, 96)
    direction = unit(points[others] - points[:, None])
    cosine = np.maximum(0, np.sum(direction * n[:, None], axis=2))
    masks[:, 1] = 0.62 * masks[:, 1] + 0.66 * np.max(cosine * np.maximum(0, 1 - distances / 0.024), axis=1)
    finger_weights = weights[np.ravel(chains)]
    # Preserve which wrist owns a vertex even where the hands overlap.
    joint = finger_weights.argmax(0)
    # Keep the two strongest influences on the same finger. Blending every
    # knuckle directly to the wrist straightens the distal phalanges.
    current = finger_weights.max(0)
    previous = finger_weights[np.maximum(joint - 1, 0), np.arange(len(vertices))]
    following = finger_weights[np.minimum(joint + 1, 14), np.arange(len(vertices))]
    blend_next = (joint % 3 < 2) & (following > np.where(joint % 3 == 0, 1 - current - following, previous))
    index = np.where(blend_next, joint + 1, joint)
    strength = np.where(blend_next, following, current)
    strength /= np.where(
        index % 3 == 0, 1, np.maximum(1e-7, current + np.where(blend_next, following, previous))
    )
    binding = np.column_stack((side * (1 + index), strength))
    # Skin folds run across the proximal and distal knuckles.
    for chain in chains[1:]:
        for last, joint_id in zip(chain, chain[1:]):
            direct = unit(joints[joint_id] - joints[last])
            rel = vertices - joints[joint_id]
            across_joint = np.abs(rel @ direct)
            distance = np.linalg.norm(rel, axis=1)
            fold = np.clip((0.014 - distance) / 0.006, 0, 1) * np.exp(-((across_joint / 0.0032) ** 2))
            masks[:, 0] = np.where(masks[:, 0] > 0.04, masks[:, 0], np.minimum(masks[:, 0], -fold))
    grip_points = np.asarray(pivots) @ basis * [side * scale, scale, scale] + wrist
    weight = np.clip((vertices[:, 0] + 0.055) / 0.049, 0, 1)
    axes = basis * [side, 1, 1]
    # Bone coordinates are the posed grip. Invert each local rotation to
    # return to the original, open GNM hand with a true phalanx chain.
    opened = []
    prev = np.eye(3)
    for i, r in enumerate(rotations):
        placed = axes.T @ r @ axes
        if i % 3 == 0:
            prev = np.eye(3)
        opened.append(Rotation.from_matrix(prev @ placed.T).as_quat())
        prev = placed
    vertical = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, -1]])
    wave = Rotation.from_matrix(vertical.T @ basis).as_quat()
    return indices, points, masks, binding, grip_points, weight, opened, wave
