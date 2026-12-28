import { Bone, BufferGeometry, MathUtils, Matrix4, Quaternion, Vector3 } from "three";

interface Hand {
  sign: number;
  fingers: Bone[];
  arm: { end: Vector3 };
}

const { smoothstep } = MathUtils;

// 掌側から親指へ重みが切り替わる水かきと、拳を曲げた内側だけを緩める。
// 指腹まで均すと紙を押さえる指先が浮く。距離は伸ばした掌のmm座標。
function mobility(x: number, y: number) {
  const base = 84 - Math.max(0, -x) * 0.4;
  const thumb = smoothstep(x, 8, 27) * smoothstep(y, 11, 36) * (1 - smoothstep(y, 53, 69));
  const knuckle =
    smoothstep(y, base - 29, base - 10) * (1 - smoothstep(y, base + 31, base + 45)) * (1 - smoothstep(x, 33, 49));
  return 0.64 * Math.max(thumb, knuckle);
}

// 関節ごとに別の方向へ引かれる頂点を、曲げた後の座標でならす。
// 前腕の動きは掌に対して剛体変換なので、指の姿勢が同じ間は再計算しない。
export function fingerFit(geometry: BufferGeometry, hand: Hand) {
  const { position, normal, uv1, palmMap } = geometry.attributes;
  const { sign, fingers } = hand;
  const pivots = fingers.map((_, i) => {
    const p = hand.arm.end.clone();
    for (let k = i - (i % 3); k <= i; k++) p.add(fingers[k].position);
    return p;
  });
  const frame = fingers.map(() => new Matrix4());
  const previous = fingers.map(() => new Quaternion(0, 0, 0, 0));
  const wrist = new Matrix4();
  const root = (id: number) => (id % 3 === 0 ? wrist : frame[id - 1]);
  const sites: number[] = [];
  const labels = new Map<number, number>();
  const movable: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const sameHand = uv1.getX(i) * sign > 0;
    if (!sameHand) continue;
    const amount = mobility(palmMap.getX(i), palmMap.getY(i));
    if (!amount) continue;
    labels.set(i, sites.length);
    sites.push(i);
    movable.push(amount);
  }
  const count = sites.length;
  const site = (i: number) => {
    const id = labels.get(i);
    if (id !== undefined) return id;
    labels.set(i, sites.length);
    return sites.push(i) - 1;
  };
  const adjacent = Array.from({ length: count }, () => [] as number[]);
  const faces: number[] = [];
  const triangles = geometry.index!.array;
  for (let i = 0; i < triangles.length; i += 3) {
    const tri = [triangles[i], triangles[i + 1], triangles[i + 2]];
    const near = tri.some(i => (labels.get(i) ?? count) < count);
    if (!near) continue;
    const indices = tri.map(site);
    faces.push(...indices);
    for (let k = 0; k < 3; k++) adjacent[indices[k]]?.push(indices[(k + 1) % 3]);
  }
  const samples = sites.map(i => {
    const id = Math.round(uv1.getX(i) * sign) - 1;
    const point = new Vector3().fromBufferAttribute(position, i);
    return { i, point, a: id < 0 ? wrist : root(id), b: frame[id] ?? wrist, t: uv1.getY(i) };
  });
  const points = samples.map(() => new Vector3());
  const buffer = samples.map(() => new Vector3());
  const outward = samples.map(() => new Vector3());
  const rows = adjacent.map((ids, i) => {
    const weight = ids.map(j => 1 / Math.max(0.0007, samples[i].point.distanceTo(samples[j].point)));
    const sum = weight.reduce((a, b) => a + b, 0);
    return { ids, weights: weight.map(w => (w * movable[i]) / sum), keep: 1 - movable[i] };
  });
  const matrix = new Matrix4();
  const v = new Vector3();
  const e = new Vector3();
  const f = new Vector3();
  return () => {
    const changed = fingers.some((joint, i) => !previous[i].equals(joint.quaternion));
    if (!changed) return;
    for (let j = 0; j < fingers.length; ++j) {
      const q = previous[j].copy(fingers[j].quaternion);
      const pivot = pivots[j];
      const shift = v.copy(pivot).applyQuaternion(q).negate().add(pivot);
      frame[j].multiplyMatrices(root(j), matrix.makeRotationFromQuaternion(q).setPosition(shift));
    }
    for (let j = 0; j < samples.length; ++j) {
      const { point, a, b, t } = samples[j];
      points[j].copy(point).applyMatrix4(a).lerp(v.copy(point).applyMatrix4(b), t);
      buffer[j].copy(points[j]);
      outward[j].set(0, 0, 0);
    }
    // 偶数回で元のバッファに戻る。周囲1列は動かさず爪先との境界を保つ。
    for (let pass = 0; pass < 8; pass++) {
      const src = pass % 2 ? buffer : points;
      const dst = pass % 2 ? points : buffer;
      for (let j = 0; j < count; ++j) {
        const { ids, weights, keep } = rows[j];
        const target = dst[j].copy(src[j]).multiplyScalar(keep);
        for (let k = 0; k < ids.length; ++k) target.addScaledVector(src[ids[k]], weights[k]);
      }
    }
    for (let j = 0; j < faces.length; j += 3) {
      const a = faces[j],
        b = faces[j + 1],
        c = faces[j + 2];
      e.subVectors(points[b], points[a]).cross(f.subVectors(points[c], points[a]));
      outward[a].add(e);
      outward[b].add(e);
      outward[c].add(e);
    }
    // three.js が位置と法線に再度スキニングを掛けるため、同じ混合行列で逆変換する。
    for (let j = 0; j < count; ++j) {
      const { i, a, b, t } = samples[j];
      for (let k = 0; k < 16; ++k) matrix.elements[k] = a.elements[k] * (1 - t) + b.elements[k] * t;
      matrix.invert();
      const p = points[j].applyMatrix4(matrix);
      const n = outward[j].transformDirection(matrix);
      position.setXYZ(i, p.x, p.y, p.z);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
  };
}
