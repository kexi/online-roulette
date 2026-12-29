import { type Bone, type SkinnedMesh, MathUtils, Quaternion, Vector3 } from "three";
import { skinPatch } from "./newsSkinPatch";

const { smoothstep } = MathUtils;
interface Arm {
  start: Vector3;
  first: Bone;
  hinge: Bone;
  tip: Bone;
}

// GNMの腕は肩・肘・手首が8、32、56番目の断面に対応する。
// 手首の途中で線形スキニングに戻すと、掌を返すほど手根部が細くなる。
const joint = 32 / 56;

export function crewArm(mesh: SkinnedMesh, arm: Arm) {
  const { geometry, skeleton } = mesh;
  const { position, normal, uv1, _straight, armMap, skinIndex, skinWeight } = geometry.attributes;
  const wrist = skeleton.bones.indexOf(arm.tip);
  const shoulder = skeleton.bones.indexOf(arm.first);
  const { sites, count, normals } = skinPatch(geometry, i => {
    const sameSide = position.getX(i) * arm.start.x > 0;
    const exposed = uv1.getX(i) === 0 && uv1.getY(i) > 0.34;
    const heel = skinIndex.getY(i) === wrist && skinWeight.getY(i) < 1;
    return sameSide && (exposed || heel);
  });
  const elbow = arm.start.clone().add(arm.hinge.position);
  const upper = arm.hinge.position.clone().normalize();
  const armLength = arm.hinge.position.length();
  const forearmLength = arm.tip.position.length();
  const lower = arm.tip.position.clone().normalize();
  const held = upper.angleTo(lower);
  const bind = new Quaternion().setFromUnitVectors(upper, lower);
  const unbend = bind.clone().invert();
  const pivot = arm.tip.position.clone().applyQuaternion(unbend);
  const inside = lower.clone().projectOnPlane(upper).normalize();
  const crease = lower.clone().sub(upper).normalize();
  const outside = lower.clone().cross(upper).normalize();
  const rotation = new Quaternion();
  const samples = sites.map(i => {
    const t = uv1.getX(i) === 0 ? uv1.getY(i) : 1;
    const weight = skinIndex.getY(i) === wrist ? skinWeight.getY(i) : skinIndex.getX(i) === wrist ? 1 : 0;
    const arc = smoothstep(t, joint - 0.16, joint + 0.16);
    const lift = smoothstep(t, 0.35, 0.51);
    const reach = smoothstep(t, 0.351, 0.46) * (1 - smoothstep(t, 0.67, 0.79));
    const folded = new Vector3().fromBufferAttribute(position, i).sub(elbow);
    // 関節の内側と外側で頂点の間隔が違う。頂点列の番号だけで捻ると
    // 肘のすぐ下に余りが集中するため、前腕骨に沿った長さで分配する。
    const span = folded.dot(lower) / forearmLength;
    const roll = smoothstep(t, 0.57, 0.69) * Math.max(smoothstep(span, 0.085, 0.924), smoothstep(t, 0.9, 0.97));
    const contact = smoothstep(folded.dot(crease), 0.014, 0.052) * (1 - smoothstep(Math.abs(t - joint), 0.053, 0.152));
    folded.applyQuaternion(rotation.identity().slerp(bind, arc).invert());
    const lateral = folded.dot(outside) * Math.sign(arm.start.x);
    const marked = t < 0.88;
    const distance = (t - joint) * (56 / 24) * (t < joint ? armLength : forearmLength);
    armMap.setXYZ(i, lateral / 0.08, distance / 0.3, marked ? folded.dot(inside) / 0.08 : 0);
    const extend = new Vector3().fromBufferAttribute(_straight, i).sub(folded).multiplyScalar(reach);
    const side = Math.sign(t - joint) * smoothstep(Math.abs(t - joint), 0.033, 0.11);
    return { weight, arc, contact: contact * (0.5 - arc), side, reach, lift: lift * (1 - roll), roll, folded, extend };
  });
  // 肩座標で肘と手首を解く。GPUでは肩の回転だけを掛け、指先は通常の骨に残す。
  for (let k = 0; k < count; ++k) {
    const i = sites[k];
    skinIndex.setXY(i, shoulder, shoulder);
    skinWeight.setXY(i, 1, 0);
  }
  const lastWrist = new Quaternion(0, 0, 0, 0);
  const bendWrist = new Quaternion();
  const bendAxis = new Vector3();
  const wristAxis = new Vector3();
  const last = new Quaternion(0, 0, 0, 0);
  const points = new Float64Array(3 * sites.length);
  const p = new Vector3();
  const along = new Vector3();
  const inward = new Vector3();
  const swing = new Quaternion();
  const twist = new Quaternion();
  return () => {
    const hinge = arm.hinge.quaternion;
    const hand = arm.tip.quaternion;
    const unchanged = Math.abs(hinge.dot(last)) > 0.99999995 && Math.abs(hand.dot(lastWrist)) > 0.99999995;
    if (unchanged) return;
    last.copy(hinge);
    lastWrist.copy(hand);
    bendWrist.copy(unbend).multiply(hand).multiply(bind);
    wristAxis.set(bendWrist.x, bendWrist.y, bendWrist.z);
    const wristAngle = 2 * Math.atan2(wristAxis.length(), Math.abs(bendWrist.w));
    wristAxis.normalize().multiplyScalar(bendWrist.w < 0 ? -1 : 1);
    const forearm = p.copy(lower).applyQuaternion(hinge);
    swing.setFromUnitVectors(upper, forearm);
    bendAxis.set(swing.x, swing.y, swing.z).normalize();
    const angle = upper.angleTo(forearm);
    const extension = Math.max(0, 1 - (angle / held) ** 2);
    // 前腕の回内を肘頭まで渡すと、掌を返すだけで上腕の内側が裏へ回る。
    // 伸び切ったときは曲げる面が定まらないので、上腕の軸回転を止める。
    const swivel = -Math.atan2(forearm.dot(outside), Math.max(0, forearm.dot(inside))) * smoothstep(angle, 0.23, 1.24);
    // 深く曲げると上腕と前腕が接する。内側まで骨と一緒に回すと
    // 接触する皮膚が突き抜けるため、そこだけ曲げ角の二等分面に沿わせる。
    const compression = Math.max(0, angle - held + 0.21) / Math.max(angle, 1);
    const closed = smoothstep(angle, 2.19, 2.52);
    along.addVectors(upper, forearm).normalize();
    inward.subVectors(forearm, upper).normalize();
    const half = Math.sin(angle / 2);
    const opening = Math.cos(angle / 2);
    twist.copy(swing).invert().multiply(hinge).multiply(bind);
    const sine = twist.x * upper.x + twist.y * upper.y + twist.z * upper.z;
    const roll = 2 * Math.atan2(twist.w < 0 ? -sine : sine, Math.abs(twist.w));
    // 紙を支える姿勢の屈筋は原型に含まれる。前腕を返して橈骨が回るときと
    // 原型より深くたたむときだけ、肘の内側へ寄る肉の厚みを補う。
    const turned = smoothstep(Math.abs(roll - swivel), 0.52, 1.92);
    const flex = smoothstep(angle, 1.05, 2.25) * Math.max(closed, turned);
    // 腕ごとに回転軸を共有し、各頂点で同じ球面補間の角度を求め直さない。
    for (let k = 0; k < samples.length; ++k) {
      const sample = samples[k];
      p.copy(sample.folded).addScaledVector(sample.extend, extension);
      const carpus = sample.weight > 0;
      if (carpus)
        p.sub(pivot)
          .applyQuaternion(rotation.setFromAxisAngle(wristAxis, wristAngle * sample.weight))
          .add(pivot);
      twist.setFromAxisAngle(upper, sample.lift * swivel + sample.roll * roll);
      rotation.setFromAxisAngle(bendAxis, angle * (sample.arc + sample.contact * compression)).multiply(twist);
      p.applyQuaternion(rotation);
      const insideBend = flex > 0 && sample.reach > 0;
      if (insideBend) {
        const x = p.dot(along),
          y = p.dot(inward);
        const depth = y * opening - Math.abs(x) * half;
        const pressure = smoothstep(depth, -0.023, 0.011) * smoothstep(y, 0.034, 0.071);
        const volume = flex * pressure * sample.reach * Math.exp(-(((y - 0.074 + 0.008 * closed) / 0.033) ** 2));
        const compressed = x - (0.014 + 0.04 * compression) * volume * Math.tanh(x / 0.027);
        const overlap = 0.002 - Math.sign(sample.side) * compressed;
        const repel = overlap > 0.005 ? overlap : Math.max(0, overlap + 0.005) ** 2 / 0.02;
        p.addScaledVector(along, compressed - x + sample.side * closed * repel * sample.reach);
      }
      p.toArray(points, 3 * k);
    }
    const outward = normals(points);
    for (let k = 0; k < count; ++k) {
      const i = sites[k];
      p.fromArray(points, 3 * k).add(elbow);
      position.setXYZ(i, p.x, p.y, p.z);
      p.fromArray(outward, 3 * k).normalize();
      normal.setXYZ(i, p.x, p.y, p.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
  };
}
