import { Group, MathUtils, SkinnedMesh } from "three";
import type { NewsPose } from "./newsActions";

const { smoothstep } = MathUtils;

// スカートを押さえる範囲を型紙上で拾う。後段で膝と歩幅に沿わせるので、
// 骨の変換後に指で直接押し戻すと、指と太腿の間へ布が食い込む。
export function handCloth(body: Group) {
  const mesh = body.getObjectByName("Skirt");
  const skirt = mesh instanceof SkinnedMesh;
  if (!skirt) return;
  const { position, restPosition: rest, uv } = mesh.geometry.attributes;
  function panels() {
    const lap = [],
      sides = [];
    for (let i = 0; i < uv.count; i++) {
      const v = uv.getY(i);
      const reach = smoothstep(v, 0.32, 0.42) * (1 - smoothstep(v, 0.71, 0.8));
      if (!reach) continue;
      const u = 0.5 - Math.abs(uv.getX(i) - 0.5);
      const seat = reach * smoothstep(u, 0, 0.034) * (1 - smoothstep(u, 0.121, 0.166));
      const flank = reach * smoothstep(u, 0.09, 0.135) * (1 - smoothstep(u, 0.368, 0.435));
      const sign = Math.sign(rest.getX(i));
      if (seat) lap.push({ i, weight: seat, sign });
      if (flank) sides.push({ i, weight: flank, sign });
    }
    return { lap, sides };
  }
  let pattern: ReturnType<typeof panels> | undefined;
  return (pose: NewsPose, speed: number) => {
    const absent = speed <= 0.75 || pose.stand < 0 || pose.holdCard || pose.dance || pose.tpose;
    if (absent) return;
    const lap = pose.walkOn ? 0 : 1 - smoothstep(pose.stand, 0.015, 0.18);
    const side = smoothstep(pose.stand, 0.74, 0.97);
    const weight = smoothstep(speed, 0.75, 1.32) * (lap + side);
    if (!weight) return;
    pattern ??= panels();
    const release = 1 - smoothstep(Math.max(pose.raise, pose.reach), 0, 0.24);
    const region = lap ? pattern.lap : pattern.sides;
    for (const vertex of region) {
      const { i, sign } = vertex;
      const amount = vertex.weight * weight * (sign > 0 ? release : 1);
      const x = position.getX(i);
      const dx = x - rest.getX(i);
      if (side) {
        // 歩行中は手へ向かう横方向だけを抑え、裾の上下・前後の揺れを残す。
        // 後段で膝の輪郭へ押し出される幅と、指先の丸みを確保する。
        const over = sign * dx + 0.003;
        const blowingOut = over > 0;
        if (blowingOut) position.setX(i, x - sign * amount * over);
        continue;
      }
      // 膝の上では掌の重みで動きが止まる。着席時の変位は
      // skirtContact で16%になるため、押し込み量は仕上がりで約1.2mm。
      const y = position.getY(i),
        z = position.getZ(i);
      position.setXYZ(i, x - amount * dx, y + amount * (rest.getY(i) - y - 0.00725), z + amount * (rest.getZ(i) - z));
    }
  };
}
