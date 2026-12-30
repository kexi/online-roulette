import { Box3, BufferGeometry, MathUtils, Mesh, type Object3D } from "three";

const { smoothstep } = MathUtils;

// 本番の椅子とプレビューはジオメトリを共有している。クッションと
// 背もたれが連結された革の部品だけを試着用に複製する。
export function previewSeat(chair: Object3D) {
  const cover = chair.children.find((child): child is Mesh => {
    const mesh = child instanceof Mesh;
    if (!mesh) return false;
    const { min, max } = new Box3().setFromBufferAttribute(child.geometry.attributes.position);
    return min.y > 0.39 && min.y < 0.41 && max.z > 0.235;
  });
  if (!cover) return () => undefined;
  const geometry = cover.geometry.clone();
  cover.geometry = geometry;
  const { position, normal } = geometry.attributes;
  const active = new Set<number>();
  const patch: { i: number; y: number; trousers: number; skirt: number }[] = [];
  for (let i = 0; i < position.count; i++) {
    const x = Math.abs(position.getX(i));
    const y = position.getY(i);
    const z = position.getZ(i);
    const fixed = y > 0.5 || z <= -0.13;
    if (fixed) continue;
    active.add(i);
    // 腰が浮いても裾は膝裏に垂れている。荷重に合わせて前端を戻すと
    // 立ち上がる途中に布を横切るので、丸みの奥行きは空席時から確保する。
    position.setZ(i, z - 0.021 * smoothstep(z, 0.095, 0.236));
    const foam = smoothstep(z, -0.135, -0.042) * MathUtils.clamp((y - 0.413) / 0.067, 0, 1);
    // 前端まで同じ深さにすると膝裏で革が折れ、外周を固定すると
    // 横から見た座面が平らなままなので、前ほど荷重を軽く広く散らす。
    const front = smoothstep(z, -0.025, 0.107);
    const width = 0.184 + 0.072 * front;
    // 左右で上着の裾の下がり方が異なる。腰の部分だけ荷重の中心をずらす。
    const across = Math.abs(position.getX(i) + 0.005 * (1 - front));
    const pressure = 1 - 0.39 * smoothstep(z, 0.075, 0.225);
    const rim = 0.195 * smoothstep(z, -0.02, 0.075) * (1 - smoothstep(z, 0.078, 0.24));
    const trousers = foam * MathUtils.lerp(pressure, rim, smoothstep(across, 0.057, width));
    const skirt = foam * (1 - smoothstep(x, 0.116, 0.196));
    patch.push({ i, y, trousers, skirt });
  }
  // 背・肘も同じメッシュにある。動く頂点を含む面だけで法線を更新する。
  const surface = new BufferGeometry();
  const faces: number[] = [];
  const index = geometry.index!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    const cushion = active.has(a) || active.has(b) || active.has(c);
    if (cushion) faces.push(a, b, c);
  }
  surface.setIndex(faces);
  surface.setAttribute("position", position);
  let last = -1;
  let draped = false;
  return (subject: string, stand: number) => {
    const skirt = subject === "AnchorF";
    const crew = subject === "AD";
    // スカートと脚は座面を支持面として既に変形する。ズボンと同じだけ
    // 沈めると、着座時に臀部とクッションの間が開いてしまう。
    const depth = skirt ? 0.007 : crew ? 0.032 : 0.048;
    const contact = skirt ? 0.32 : crew ? 0.156 : 0.184;
    const load = depth * (1 - smoothstep(stand, 0, contact));
    const unchanged = last === load && skirt === draped;
    if (unchanged) return;
    last = load;
    draped = skirt;
    for (const p of patch) position.setY(p.i, p.y - load * (skirt ? p.skirt : p.trousers));
    position.needsUpdate = true;
    surface.computeVertexNormals();
    const n = surface.attributes.normal;
    for (const { i } of patch) normal.setXYZ(i, n.getX(i), n.getY(i), n.getZ(i));
    normal.needsUpdate = true;
  };
}
