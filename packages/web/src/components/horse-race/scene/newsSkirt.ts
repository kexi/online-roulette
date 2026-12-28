import { Bone, MathUtils, SkinnedMesh, Vector3 } from "three";

type Leg = { first: Bone; hinge: Bone; tip: Bone; start: Vector3 };
const { smoothstep, lerp, clamp } = MathUtils;

// The flare surrounds BOTH knees. Skinning each half to the nearer thigh
// tears the panel at centre front on the first stride.
export function skirtContact(mesh: SkinnedMesh, legs: Leg[], hip: Vector3) {
  const { position, restPosition: rest, uv, _cloth: cut } = mesh.geometry.attributes;
  const legsAt = legs.map(leg => ({ leg, knee: new Vector3(), calf: new Vector3() }));
  const pattern = Array.from({ length: position.count }, (_, i) => {
    const a = uv.getX(i) * Math.PI * 2;
    const t = uv.getY(i);
    const c = Math.cos(a),
      s = Math.sin(a);
    const front = Math.sign(c) * Math.abs(c) ** 0.66;
    // 脇では前裾が膝に乗る面から、後ろ裾が垂れる面へ滑らかに回る。
    // 正負で分けたべき乗は脇線の傾きが無限大になり、裾先が尖る。
    const radius = 0.33 * (1 - smoothstep(Math.abs(c), 0.19, 0.62));
    const turn = c / (c * c + radius * radius) ** 0.17;
    const edge = Math.max(0, -cut.getW(i));
    // ウエスト位置を補正しても膝から裾までの長さは型紙の実寸に従う。
    const station = hip.y - rest.getY(i);
    const sitting = station + 0.058;
    const flare = smoothstep(t, 0.2, 1);
    const waist = 1 - smoothstep(t, 0.1, 0.31);
    const wrap = smoothstep(station, 0.24, 0.41) * s * s;
    const width = 0.164 + 0.026 * flare - 0.018 * wrap;
    const lap = 0.5 * (turn + Math.hypot(turn, radius));
    const out = sitting + 0.093 * lap * (1 - smoothstep(sitting, 0.16, 0.47)) - 0.136 * (lap - turn);
    const around = smoothstep(out, 0.35, 0.49);
    const across = 0.079 - 0.042 * Math.max(0, out);
    const top = turn * across + 0.023 * Math.sin(Math.abs(s) * Math.PI) + 0.006 * lap;
    const corner = clamp((out - 0.36) / 0.14, 0, 1);
    const d = Math.min(out, 0.36) + 0.092 * Math.sin(Math.PI * 0.5 * corner) - (0.036 - 0.078 * c) * wrap;
    const drape = top - 0.106 * corner ** 2 - 0.044 * around * (1 - lap);
    const panel = new Vector3().fromBufferAttribute(rest, i).sub(hip);
    return { i, front, s, c, station, flare, waist, width, d, drape, panel, edge };
  });
  const p = new Vector3(),
    q = new Vector3(),
    delta = new Vector3();
  const outside = (point: Vector3, nx: number, nz: number) => {
    let limit = -Infinity;
    for (const { leg, knee, calf } of legsAt) {
      const above = point.y - knee.y;
      const soft = 0.5 * (above + Math.hypot(above, 0.055));
      const fraction = clamp(1 + soft / Math.min(knee.y, -0.11), 0, 1);
      const shin = clamp((above - soft) / Math.min(calf.y, -0.42), 0, 0.31);
      const release = smoothstep(shin, 0, 0.085) * smoothstep(calf.z * -0.8, 0.08, 0.36) * Math.max(0, nz);
      const x = leg.start.x - hip.x + knee.x * fraction + calf.x * shin;
      const z = leg.start.z - hip.z + knee.z * fraction + calf.z * shin * (1 - 0.72 * release);
      const pad = 0.074 + 0.012 * smoothstep(above, 0.035, 0.2) - 0.009 * smoothstep(shin, 0.06, 0.18);
      limit = Math.max(limit, nx * x + nz * z + pad);
    }
    const gap = limit - nx * point.x - nz * point.z;
    return 0.5 * (gap + Math.hypot(0.012, gap));
  };
  // 歩行と着座を補間すると膝の手前を直線で横切る。腰の高さに関係なく、
  // 最後に前身頃を左右の膝頭とその間を結ぶ丸い面に沿わせる。
  const support = (point: Vector3, weight: number) => {
    const [right, left] = legsAt;
    const start = right.leg.start.x - hip.x + right.knee.x;
    const end = left.leg.start.x - hip.x + left.knee.x;
    const span = end - start;
    const t = Math.abs(span) < 0.001 ? 0.5 : clamp((point.x - start) / span, 0, 1);
    const x = point.x - lerp(start, end, t);
    const y = point.y - lerp(right.knee.y, left.knee.y, t);
    const z = lerp(right.leg.start.z + right.knee.z, left.leg.start.z + left.knee.z, t) - hip.z;
    const r2 = (x / 0.06) ** 2 + (y / 0.074) ** 2;
    const clear = r2 >= 1 || point.z > z + 0.052;
    if (clear) return;
    const limit = z + 0.041 * Math.sqrt(1 - r2);
    const gap = limit - point.z;
    const push = 0.5 * (gap + Math.hypot(gap, 0.005));
    point.z += weight * push * (1 - smoothstep(r2, 0.55, 1));
  };
  return () => {
    for (const { leg, knee, calf } of legsAt) {
      knee.copy(leg.hinge.position).applyQuaternion(leg.first.quaternion);
      calf
        .copy(leg.tip.position)
        .normalize()
        .applyQuaternion(leg.hinge.quaternion)
        .applyQuaternion(leg.first.quaternion);
    }
    const [right, left] = legsAt;
    const swing = (right.knee.z + left.knee.z) * 0.5;
    const height = -(right.knee.y + left.knee.y) * 0.5;
    const angle = Math.atan2(Math.max(0, swing), height);
    const seated = smoothstep(angle, 0.53, 1.36);
    const bend = smoothstep(seated, 0, 0.1);
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    const length = legs[0].hinge.position.length();
    const pressure = seated ? mesh.geometry.getAttribute("handPressure")?.array : undefined;
    for (const { i, front, s, c, station, flare, waist, width, d, drape, panel, edge } of pattern) {
      delta.fromBufferAttribute(position, i).sub(panel).sub(hip);
      const u = clamp(station / length, 0, 1);
      const below = Math.max(0, station - length);
      const nearR = right.knee.z * u + below * right.calf.z;
      const nearL = left.knee.z * u + below * left.calf.z;
      const sx = lerp(right.knee.x * u + below * right.calf.x, left.knee.x * u + below * left.calf.x, (s + 1) * 0.5);
      const swingZ = (nearR + nearL) * 0.5;
      const spread = Math.abs(nearR - nearL) * 0.5;
      p.copy(panel);
      const unpinned = smoothstep(station, 0.02, 0.168);
      p.x += sx * (0.94 - 0.12 * flare) * unpinned;
      p.z += unpinned * (swingZ * (1 - 0.54 * flare) + spread * (s * 0.32 * Math.sign(nearL - nearR) + 0.87 * front));
      p.y += (length - height) * u * 0.64 + spread * flare * (0.09 + 0.17 * Math.abs(c));
      // 弧長を膝頭で下に回す。座面と膝裏の間では、後ろ裾は座面に沿わせる。
      q.set(s * (width - (edge > 0 ? 0.0011 : 0)), drape * sin - d * cos, d * sin + drape * cos);
      q.x += sx + (Math.abs(s) < 0.00001 && c < 0 ? panel.x : 0);
      q.y += flare * (0.0027 * Math.sin(111 * d + 9 * s) - 0.003 * c);
      q.z += 0.25 * (panel.z - 0.15 * c) * flare;
      p.lerp(q, seated * (1 - waist));
      p.addScaledVector(delta, smoothstep(station, -0.012, 0.136) * (1 - 0.84 * seated));
      // Support planes of the two swept leg capsules. Project after adding
      // wind so even a fast direction reversal cannot pull the hem through a knee.
      const moving = smoothstep(station, 0.09, 0.25) * (1 - seated);
      if (moving > 0) {
        const norm = Math.hypot(0.71 * s, c);
        const nx = (0.71 * s) / norm,
          nz = c / norm;
        const push = outside(p, nx, nz) * moving;
        p.x += push * nx;
        p.z += push * nz;
      }
      const overKnees = front > 0 && station > 0.18 && bend > 0;
      if (overKnees) support(p, bend * smoothstep(front, 0, 0.34));
      if (pressure) p.y -= 0.00055 * pressure[i] * seated;
      p.add(hip);
      position.setXYZ(i, p.x, p.y, p.z);
    }
    position.needsUpdate = true;
  };
}
