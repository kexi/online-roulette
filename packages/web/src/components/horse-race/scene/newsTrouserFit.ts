import { MathUtils, Matrix4, type SkinnedMesh, Vector3 } from "three";

const { smoothstep } = MathUtils;

export type InseamSample = { i: number; point: Vector3; sum: Vector3; ring: Vector3[]; inverse?: Matrix4 };

// 左右の脚は股下で連続したメッシュになっている。
// 左右の筒を別々に押しのけると、脚を交差するたび縫い目が折り返す。
export function suitDrape(mesh: SkinnedMesh, points: InseamSample[], gain: Float32Array) {
  const { _cloth: cut, restPosition: origin } = mesh.geometry.attributes;
  const pelvis = mesh.skeleton.getBoneByName("Pelvis")!;
  const torso = mesh.skeleton.getBoneByName("Torso")!;
  const legs = ["R", "L"].map(side => ({
    hip: mesh.skeleton.getBoneByName("Hip" + side)!,
    knee: mesh.skeleton.getBoneByName("Knee" + side)!,
    axis: new Vector3(),
    fold: 0,
    bend: 0,
    sweep: 0,
    press: 0,
    direction: side === "R" ? -1 : 1,
  }));
  const strip = points.map(({ i, point, ring, sum }) => {
    const x = Math.abs(cut.getX(i)),
      length = cut.getW(i);
    const side = Number(cut.getX(i) < 0);
    // 毎フレームの指数計算を避け、股から斜めに入る山と谷を型紙上で決めておく。
    const line = length - 0.6 + 0.05 * (0.77 - x);
    const fold =
      Math.exp(-((line / 0.016) ** 2)) -
      0.55 * Math.exp(-(((line - 0.026) / 0.018) ** 2)) +
      0.4 * Math.exp(-(((line + 0.035) / 0.021) ** 2));
    const front = smoothstep(origin.getY(i), 0.525, 0.578) * smoothstep(cut.getY(i), 0.29, 0.73);
    const roll = 0.005 * gain[i] * fold * smoothstep(cut.getY(i), 0.06, 0.85) * smoothstep(x, 0.16, 0.48);
    return {
      point,
      ring,
      inv: 1 / ring.length,
      blend: gain[i],
      ease: 1 - smoothstep(length, 0.421, 0.577),
      lower: 0.95 * (1 - smoothstep(length, 0.517, 0.63)),
      frontSlack: 0.96 * front * (1 - smoothstep(length, 0.55, 0.68)),
      allowance: 0.0114 * front * smoothstep(length, 0.48, 0.58) * gain[i],
      tension: gain[i] * smoothstep(length, 0.512, 0.596) * (1 - smoothstep(length, 0.653, 0.72)),
      // 法線を集計するまで sum は空いている。接触前の形を別配列へ複製せず一時保持。
      initial: sum,
      crease: 0.94 * front * smoothstep(length, 0.47, 0.53) * (1 - smoothstep(length, 0.58, 0.66)),
      leg: legs[side],
      roll,
    };
  });
  const creaseLine = strip.filter(v => v.crease);
  const links = strip.flatMap(q => q.ring);

  // 内側だけを胴へ押し込むと股下が折り返す。左右の縫い目をまたいで隣の三角形へ張力を渡す。
  function relax(passes: number, factor: number) {
    for (let pass = 0; pass < passes; pass++) {
      let j = 0;
      for (let i = 0; i < strip.length; i++) {
        const { point: p, ring, inv, blend } = strip[i];
        let x = 0,
          y = 0,
          z = 0;
        const end = j + ring.length;
        for (; j < end; j++) {
          const q = links[j];
          x += q.x;
          y += q.y;
          z += q.z;
        }
        const t = blend * factor;
        p.x += (x * inv - p.x) * t;
        p.y += (y * inv - p.y) * t;
        p.z += (z * inv - p.z) * t;
      }
    }
  }
  const local = new Matrix4(),
    back = new Matrix4();
  const a = new Vector3(),
    b = new Vector3(),
    n = new Vector3();
  return () => {
    for (const leg of legs) leg.axis.copy(leg.knee.position).applyQuaternion(leg.hip.quaternion).normalize();
    local.copy(pelvis.matrixWorld).invert().multiply(torso.matrixWorld);
    back.copy(local).invert();
    const seated = smoothstep(Math.min(legs[0].axis.z, legs[1].axis.z), 0.6, 0.94);
    // 着座姿勢で膝裏まで引くと布が浮く。座面に沿う部分を弱め、股ぐりだけに落ち分を足す。
    // 前後へ踏み出しただけで縫い代を緩めると、脚を閉じたときに左右の布が突き抜ける。
    const open =
      smoothstep(legs[1].axis.x - legs[0].axis.x, 0.135, 0.19) *
      smoothstep(legs[0].axis.distanceToSquared(legs[1].axis), 0.04, 0.16) *
      (1 - seated);
    const strain = open * smoothstep(Math.abs(legs[1].axis.z - legs[0].axis.z), 0.25, 0.44);
    const drop = (0.021 + 0.006 * seated) * (1 - 0.157 * open);
    const grip = 1 - 0.064 * open;

    for (const leg of legs) {
      // 支え脚まで太くしないよう、左右の広がりと各膝の外転を分ける。
      leg.sweep = open * smoothstep(leg.direction * leg.axis.x, 0.11, 0.2);
      leg.press = leg.sweep * smoothstep(leg.axis.z, 0.43, 0.66);
      leg.fold = 0.38 + 0.62 * smoothstep(leg.axis.z, 0.14, 0.72);
      leg.bend = smoothstep(leg.axis.z, 0.18, 0.73);
    }
    if (open) {
      for (const { point, initial } of strip) initial.copy(point);
    }
    // 接触前は逐次過緩和で大きな折り返しを解き、接触後は弱く馴染ませる。
    relax(10, 1.68);
    for (const { point: p, blend, ease, leg, roll, frontSlack, lower, initial, allowance, tension } of strip) {
      p.applyMatrix4(local);
      a.subVectors(p, legs[0].hip.position);
      b.subVectors(p, legs[1].hip.position);
      const u = a.dot(legs[0].axis),
        v = b.dot(legs[1].axis);
      a.addScaledVector(legs[0].axis, -u);
      b.addScaledVector(legs[1].axis, -v);
      const span = n.subVectors(a, b).length();
      // 大腿の軸に下ろした垂線の長さだけで分けると、片脚を上げた側の布が痩せる。
      // 軸方向のずれも加味し、両軸からほぼ等距離の面へ左右の生地を寄せる。
      const apart = span > 0.02;
      if (apart) {
        const bias = 0.17 + 0.18 * smoothstep(-p.y - p.z, -0.04, 0.09);
        const d = (a.lengthSq() - b.lengthSq()) / (2 * span) + bias * (u - v);
        const touch = blend * grip * (1 - seated * ease) * (1 - smoothstep(Math.abs(d), 0.0343, 0.1015));
        const close = 0.795 - 0.055 * smoothstep(span, 0.157, 0.213);
        p.addScaledVector(n, (-close * touch * d) / span);
        p.y -= touch * drop;
        p.z += touch * 0.006;
      }
      const ridge = allowance * leg.sweep + roll * (1 - 0.62 * leg.sweep) * leg.fold;
      p.y += ridge * leg.axis.z;
      p.z -= ridge * leg.axis.y;
      // 脚を大きく開いて前後に踏むときは両方の筒に張力がかかる。片側だけ持ち上げると股底が折れる。
      const taut = strain && tension;
      if (taut) {
        const pull =
          tension *
          strain *
          smoothstep(-p.y, 0.058, 0.11) *
          (1 - smoothstep(-p.y, 0.17, 0.21)) *
          (1 - smoothstep(Math.abs(p.x), 0.12, 0.175));
        p.y += pull * 0.008;
        p.x += pull * 0.0015 * Math.max(-1, Math.min(1, p.x / 0.074));
      }
      p.applyMatrix4(back);
      if (!leg.sweep) continue;
      // 膝の上まで中央へ寄せると内腿が袋状になる。開いた側の幅を、元の型紙へ滑らかに戻す。
      const hang = lower * leg.sweep;
      const loose = hang + (1 - hang) * frontSlack * leg.sweep * leg.bend;
      if (loose) p.lerp(initial, loose);
    }
    relax(4, 0.7);
    // 最後の平滑化で前身頃の折り線がつぶれると、踏み込んだ腿の上に深いくぼみが残る。
    if (!open) return;
    for (const { point, initial, crease, leg } of creaseLine) {
      const share = leg.press * crease;
      if (share) point.lerp(initial, share);
    }
  };
}
