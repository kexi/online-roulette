import { Bone, Group, MathUtils, Quaternion, SkinnedMesh, Vector3 } from "three";
import { skirtContact } from "./newsSkirt";
import type { Person } from "./newsHead";

type Leg = { first: Bone; hinge: Bone; tip: Bone; start: Vector3 };
const { smoothstep } = MathUtils;

class Thigh {
  private readonly axis = new Vector3();
  private sin = 0;
  private cos = 1;
  private swing = 0;

  constructor(
    private readonly leg: Leg,
    private readonly radius: number,
    private readonly drape: number
  ) {}

  pose() {
    const { first, hinge } = this.leg;
    this.axis.copy(hinge.position).applyQuaternion(first.quaternion).normalize();
    // 腰を基準にした大腿軸。立位と着席だけで補間すると、立ち座りの途中で膝に刺さる。
    const a = Math.atan2(Math.max(0, this.axis.z), -this.axis.y);
    this.sin = Math.sin(a);
    this.cos = Math.cos(a);
    this.swing = this.axis.x;
  }

  get sway() {
    return this.swing;
  }

  // 太ももの外周まで押し出し、余った丈を膝の方向に逃がす。
  project(point: Vector3, outer: number, side: number, angle: number, weight: number) {
    const { sin, cos } = this;
    // 直立時まで腰の後ろを大腿前面に投影すると、背面の裾が逆に開く。
    const flex = smoothstep(sin, 0.15, 0.78);
    if (!flex) return;
    const origin = this.leg.start;
    const deltaY = point.y - origin.y;
    const deltaZ = point.z - origin.z;
    const axial = deltaZ * sin - deltaY * cos;
    const height = deltaY * sin + deltaZ * cos;
    const lateral = (point.x - origin.x - this.swing * Math.max(0, axial)) * side;
    const theta = (smoothstep(angle, 0.68, 1.57) * Math.PI) / 2;
    const across = Math.sin(theta),
      over = Math.cos(theta);
    const valley = 1 - smoothstep(angle, 0, 0.54);
    const lateralEase = smoothstep(angle, 0.91, 1.42);
    const radius = this.radius + outer - 0.046 * Math.max(0, axial) - (0.013 * valley + 0.012 * lateralEase) * sin;
    const overlap = radius - height * over - lateral * across;
    const push = 0.5 * (overlap + Math.hypot(overlap, 0.012)) * weight * flex;
    const slip = push * this.drape * over * sin * smoothstep(over, 0, 0.85);
    // 接平面まで押すだけでは脇に余った布が水平に飛び出す。太ももの
    // 丸みに沿って重力で落ちる分を、円弧からの距離で決める。
    const x = lateral + push * across;
    const h = height + push * over;
    const roll = smoothstep(sin, 0.38, 0.98) * smoothstep(push, 0, 0.045) * weight;
    const slack = Math.max(0, Math.hypot(Math.max(0, x), h) - radius + 0.043 * slip);
    const tuck = (roll * slack) / (radius + slack);
    const crease = 0.0028 * Math.sin(82 * slip + 4.5 * angle + side) * roll * smoothstep(angle, 0.36, 0.82);
    const rise = over * push - h * tuck + crease;
    const flank = smoothstep(angle, 1.02, 1.53) * (1 - smoothstep(angle, 1.65, 2.21));
    const hang = flank * (1 - smoothstep(deltaY, -0.05, 0.085)) * sin * flex;
    point.x += side * (across * push - Math.max(0, x) * tuck - 0.019 * hang);
    point.y += rise * sin - slip * cos - 0.021 * hang;
    point.z += rise * cos + slip * sin;
  }
}

export class LapContact {
  private readonly legs: Thigh[];
  private readonly panels: (() => void)[] = [];

  constructor(body: Group, role: Person, legs: Leg[]) {
    const crew = role === "AD";
    const radius = role === "AnchorF" ? 0.094 : crew ? 0.102 : 0.098;
    this.legs = legs.map(leg => new Thigh(leg, radius, crew ? 0.47 : 0.68));
    const hip = legs[0].start.clone().lerp(legs[1].start, 0.5);
    for (const mesh of body.children) {
      if (!(mesh instanceof SkinnedMesh)) continue;
      if (mesh.name === "Skirt") {
        this.panels.push(skirtContact(mesh, legs, hip));
        continue;
      }
      const jacket = mesh.name === "SuitM" || mesh.name === "JacketF";
      const tucked = mesh.name === "Shirt";
      const split = mesh.name === "SuitM";
      const layer = tucked || jacket || ["Blouse", "StaffShirt"].includes(mesh.name);
      if (!layer) continue;
      const { position, restPosition: rest, skinWeight, _cloth: cut } = mesh.geometry.attributes;
      // スラックスの上腿には生地のゆとりとプレス線の高さが加わる。
      const gap = split ? 0.017 : jacket ? 0.013 : crew ? 0.006 : 0;
      const samples = [];
      const p = new Vector3();
      for (let i = 0; i < rest.count; i++) {
        p.fromBufferAttribute(rest, i);
        const x = p.x - hip.x,
          y = p.y - hip.y,
          z = p.z - hip.z;
        const width = crew ? 0.168 : 0.154;
        const angle = Math.atan2(Math.abs(x) / width, (z - (crew ? 0.026 : -0.014)) / 0.112);
        // ウエストより下のシャツ裾まで腿に沿わせると、膝を上げるたびにズボンの表へ抜ける。
        const free = tucked ? smoothstep(y, 0.054, 0.115) : 1;
        const weight = free * (1 - smoothstep(y, 0.1, 0.182)) * (1 - smoothstep(angle, 1.54, 2.21));
        const hem = weight > 0 && z < 0.235;
        if (!hem) continue;
        const offset = gap - 0.004 * (cut?.getW(i) ?? 0);
        samples.push({ i, offset, x, angle, weight, spine: skinWeight.getY(i) });
      }
      const seam = new Vector3();
      const vertices = samples;
      const turned = new Vector3();
      // 裾にも胴のウェイトがある。スキニング後の布を押し出し、補正を元の座標へ戻す。
      this.panels.push(() => {
        // 横へ踏み出すと片膝が反対側の前裾まで届く。固定の中心線を使うと、
        // 両膝が同じ側を向いた瞬間に外側のパネルだけが腿を突き抜ける。
        const sway = split ? (this.legs[0].sway + this.legs[1].sway) * 0.5 : 0;
        for (const { i, offset, x, angle, weight, spine } of vertices) {
          p.fromBufferAttribute(position, i);
          turned.copy(p).sub(hip).applyQuaternion(this.rotation).add(hip);
          p.lerp(turned, spine);
          // 両脚が前後にずれる姿勢でも、中心線で折れ線が生じないようにする。
          const mid = sway * Math.max(0, p.z - hip.z) * 1.65;
          const left = smoothstep(x - mid, -0.045, 0.045);
          if (left < 1) {
            seam.copy(p);
            this.legs[0].project(seam, offset, -1, angle, weight);
          }
          if (left > 0) this.legs[1].project(p, offset, 1, angle, weight);
          if (left < 1) p.lerp(seam, 1 - left);
          turned.copy(p).sub(hip).applyQuaternion(this.undo).add(hip);
          p.lerp(turned, spine);
          position.setXYZ(i, p.x, p.y, p.z);
        }
        position.needsUpdate = true;
      });
    }
  }
  private readonly rotation = new Quaternion();
  private readonly undo = new Quaternion();

  apply(torso: Bone) {
    this.rotation.copy(torso.quaternion);
    this.undo.copy(torso.quaternion).invert();
    for (const leg of this.legs) leg.pose();
    for (const apply of this.panels) apply();
  }
}
