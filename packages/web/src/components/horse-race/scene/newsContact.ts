import { Bone, Group, MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";
import { jacketFit } from "./newsJacketFit";
import { changedClothNormals } from "./newsClothNormals";
import type { Person } from "./newsHead";

// 衣装の重なり順は固定。腰の周囲を円筒座標で調べ、内側の層を突き抜けた
// 頂点だけを法線方向へ戻す。接線方向を拘束すると椅子から立つ時に引っ掛かる。
const cols = 96,
  rows = 66,
  step = 0.006;
const { smoothstep } = MathUtils;

// シャツのカフスは身頃と同じメッシュにある。腕を下ろすと腰の高さに
// 来るため、着用後の位置で分類するとジャケットの裾を外へ押してしまう。
function isCuff(mesh: SkinnedMesh, i: number) {
  const shirt = mesh.name === "Shirt" || mesh.name === "Blouse";
  return shirt && mesh.geometry.attributes.restPosition.getZ(i) > 0.25;
}

class ContactSurface {
  private readonly radius = new Float32Array(rows * cols);
  private readonly weight = new Float32Array(rows * cols);
  clear() {
    this.radius.fill(0);
    this.weight.fill(0);
  }
  add(x: number, y: number, z: number, loose: boolean) {
    const v = (y + 0.126) / step;
    const u = (Math.atan2(x, z) / (Math.PI * 2) + 1) * cols;
    const r = Math.hypot(x, z);
    const valid = v >= 1 && v < rows - 1 && r > 0.06 && r < 0.26 && z < 0.144;
    if (!valid) return;
    // ベルト下には折り返した布が重なる。半径の単純平均では奥の面に
    // 引かれるので、ポロシャツの下だけ手前の面ほど重くする。
    const fold = loose ? smoothstep(z, -0.046, 0.005) * (1 - smoothstep(y, 0.002, 0.05)) : 0;
    const bias = fold ? Math.exp(96 * fold * (r - 0.11)) : 1;
    for (let j = Math.round(v) - 1; j <= Math.round(v) + 1; j++) {
      for (let i = Math.round(u) - 1; i <= Math.round(u) + 1; i++) {
        const w = bias * Math.max(0, 1 - ((i - u) ** 2 + (j - v) ** 2) * 0.44);
        const k = j * cols + (i % cols);
        this.radius[k] += w * r;
        this.weight[k] += w;
      }
    }
  }
  at(u: number, v: number) {
    const x = Math.floor(u),
      y = Math.floor(v);
    const a = y * cols + (x % cols),
      b = y * cols + ((x + 1) % cols);
    const s = u - x,
      t = v - y;
    const sample = (data: Float32Array) =>
      (data[a] * (1 - s) + data[b] * s) * (1 - t) + (data[a + cols] * (1 - s) + data[b + cols] * s) * t;
    return sample(this.radius) / Math.max(0.01, sample(this.weight));
  }
}

class Layer {
  private readonly ids: number[] = [];
  readonly bounds = new ContactSurface();
  constructor(
    private readonly mesh: SkinnedMesh,
    center: Vector3
  ) {
    const { restPosition, position, uv1 } = mesh.geometry.attributes;
    const rest = restPosition ?? position;
    const body = mesh.name === "BaseLayer";
    const selected = new Set<number>(mesh.geometry.index!.array);
    for (const i of selected) {
      const y = rest.getY(i) - center.y;
      const arm = body ? Math.abs(uv1.getX(i)) === 1 : isCuff(mesh, i);
      if (arm) continue;
      const inBand = (mesh.name === "Skirt" || y > -0.2) && y < 0.28;
      if (inBand) this.ids.push(i);
    }
  }

  resolve(center: Vector3, palette: Matrix4[], inner: ContactSurface[], outer: boolean) {
    const { position, skinWeight, skinIndex, uv } = this.mesh.geometry.attributes;
    const belted = this.mesh.name === "Skirt";
    const tucked = this.mesh.name === "Shirt";
    const tailored = this.mesh.name === "SuitM";
    const polo = this.mesh.name === "StaffShirt";
    const a = new Vector3(),
      b = new Vector3(),
      p = new Vector3(),
      n = new Vector3();
    const normal = new Matrix4();
    let moved = false;
    this.bounds.clear();
    for (const i of this.ids) {
      const base = palette[skinIndex.getX(i)],
        next = palette[skinIndex.getY(i)],
        t = skinWeight.getY(i);
      p.fromBufferAttribute(position, i);
      a.copy(p).applyMatrix4(base);
      b.copy(p).applyMatrix4(next);
      a.lerp(b, t).sub(center);
      const { x, y, z } = a;
      if (y < -0.12 || y > 0.252) continue;
      // 腿の上面は独立した膝の接触面で扱う。膝を腰の半径に含めると前裾が水平に浮く。
      const waistband = belted ? smoothstep(uv.getY(i), 0.08, 0.17) : 1;
      const flank =
        waistband * (1 - smoothstep(z, 0.014, 0.093)) * (1 - smoothstep(y, 0.149, 0.24)) * smoothstep(y, -0.12, -0.071);
      // 立位と小さな歩幅では膝が下がり、前裾の下にも大腿の立体が残る。
      // 座位でこの帯を越えたら、太ももの接平面への投影で回り込みを解く。
      const quarter = tailored ? smoothstep(z, 0.025, 0.072) * (1 - smoothstep(y, 0.006, 0.056)) : 0;
      // ポロシャツの脇はベルトの下まで続き、深い踏み込みで腰の横から前へ出る腿に当たる。
      const sideHem = polo
        ? smoothstep(Math.abs(x), 0.018, 0.061) * (1 - smoothstep(z, 0.137, 0.172)) * (1 - smoothstep(y, 0.006, 0.055))
        : 0;
      const gain = Math.max(flank, quarter, sideHem);
      const r = Math.hypot(x, z);
      if (inner.length && gain > 0 && r > 0.073) {
        const u = (Math.atan2(x, z) / (2 * Math.PI) + 1) * cols;
        const v = (y + 0.126) / step;
        let reach = 0;
        // ズボンへ入れたシャツの裾は腰の内側で下地に接触する。
        const layers = tucked && y < 0.07 ? 1 : inner.length;
        for (let j = 0; j < layers; j++) reach = Math.max(reach, inner[j].at(u, v));
        const clearance = outer ? 0.005 * (1 + quarter + 0.24 * sideHem) : 0.002;
        const overlap = reach + clearance - r;
        const push = Math.min(polo ? 0.054 : 0.041, Math.max(0, overlap)) * gain;
        if (push > 0) {
          n.set(x / r, 0, z / r);
          a.addScaledVector(n, push);
          // 補正を骨盤から型紙の座標へ移す。曲げた胴の回転もここで打ち消す。
          const m = normal.elements;
          for (let j = 0; j < 16; j++) m[j] = base.elements[j] * (1 - t) + next.elements[j] * t;
          n.transformDirection(normal.invert());
          p.addScaledVector(n, push);
          position.setXYZ(i, p.x, p.y, p.z);
          moved = true;
        }
      }
      if (!outer) this.bounds.add(a.x, a.y, a.z, this.mesh.name === "StaffPants");
    }
    if (moved) position.needsUpdate = true;
  }
}

// 胴の前後は腕や脚で隠れる。画面や描画範囲を参照せず、胴の三角形だけで
// 胸の座標系に前面と背面の深度を作る。6 mm 間隔なら姿勢ごとの全頂点対
// 全三角形の判定を避けつつ、細かいしわを布側に残せる。
const shoulderTop = 0.024;
const width = 64,
  torsoRows = 80,
  height = torsoRows + Math.ceil(shoulderTop / step);
const projectX = (x: number) => x / step + width / 2;
const projectY = (y: number) => y / step + torsoRows - 1;
const shirts = new Set(["StudioBlouse", "Blouse", "JacketF", "Shirt", "SuitM", "StaffShirt"]);

function sampleDepth(surface: Float32Array, k: number, u: number, v: number) {
  return (
    (surface[k] * (1 - u) + surface[k + 1] * u) * (1 - v) +
    (surface[k + width] * (1 - u) + surface[k + width + 1] * u) * v
  );
}

function torsoContact(nodes: SkinnedMesh[], hip: Vector3) {
  const inner = nodes.find(mesh => mesh.name === "BaseLayer")!;
  const { position, skinIndex, skinWeight, uv1 } = inner.geometry.attributes;
  const points = Array.from({ length: position.count }, (_, i) => (uv1.getX(i) === 0 ? new Vector3() : null));
  const triangles: Vector3[] = [];
  const index = inner.geometry.index!.array;
  for (let j = 0; j < index.length; j += 3) {
    const a = points[index[j]],
      b = points[index[j + 1]],
      c = points[index[j + 2]];
    const trunk = a && b && c;
    if (trunk) triangles.push(a, b, c);
  }
  const panels = nodes
    .filter(m => shirts.has(m.name))
    .map(mesh => {
      const { restPosition: rest, _cloth: cut } = mesh.geometry.attributes;
      const ids: number[] = [];
      const tucked = mesh.name === "StudioBlouse";
      for (let i = 0; i < rest.count; i++) {
        const sleeve = tucked ? cut.getY(i) !== 0 : isCuff(mesh, i);
        const torso = !sleeve && rest.getY(i) > (tucked ? 0.752 : hip.y + 0.025);
        if (torso) ids.push(i);
      }
      return { mesh, ids, tucked, rest };
    });
  const front = new Float32Array(width * height),
    back = new Float32Array(width * height);
  const next = new Vector3(),
    p = new Vector3(),
    local = new Vector3();
  const inverse = new Matrix4();
  return (palette: Matrix4[]) => {
    front.fill(-Infinity);
    back.fill(Infinity);
    for (let i = 0; i < points.length; i++) {
      const v = points[i];
      if (!v) continue;
      local.fromBufferAttribute(position, i);
      v.copy(local)
        .applyMatrix4(palette[skinIndex.getX(i)])
        .lerp(next.copy(local).applyMatrix4(palette[skinIndex.getY(i)]), skinWeight.getY(i));
      v.x = projectX(v.x);
      v.y = projectY(v.y);
    }
    for (let j = 0; j < triangles.length; j += 3) {
      const a = triangles[j],
        b = triangles[j + 1],
        c = triangles[j + 2];
      const bx = b.x - a.x,
        by = b.y - a.y,
        cx = c.x - a.x,
        cy = c.y - a.y;
      const det = bx * cy - by * cx;
      const edgeOn = Math.abs(det) < 1e-8;
      if (edgeOn) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(width - 1, Math.max(a.x, b.x, c.x));
      const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(height - 1, Math.max(a.y, b.y, c.y));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const u = ((x - a.x) * cy - (y - a.y) * cx) / det,
            v = ((y - a.y) * bx - (x - a.x) * by) / det;
          const outside = u < 0 || v < 0 || u + v > 1;
          if (outside) continue;
          const z = a.z + u * (b.z - a.z) + v * (c.z - a.z),
            k = y * width + x;
          front[k] = Math.max(front[k], z);
          back[k] = Math.min(back[k], z);
        }
    }
    for (const { mesh, ids, tucked, rest } of panels) {
      if (!mesh.visible) continue;
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      let moved = false;
      for (const i of ids) {
        const base = palette[skinIndex.getX(i)],
          tip = palette[skinIndex.getY(i)],
          t = skinWeight.getY(i);
        local.fromBufferAttribute(position, i);
        p.copy(local).applyMatrix4(base).lerp(next.copy(local).applyMatrix4(tip), t);
        const x = projectX(p.x),
          y = projectY(p.y);
        const outside = x < 0 || x >= width - 1 || y < 0 || y >= height - 1;
        if (outside) continue;
        const k = Math.floor(y) * width + Math.floor(x),
          u = x - Math.floor(x),
          v = y - Math.floor(y);
        const f = sampleDepth(front, k, u, v),
          b = sampleDepth(back, k, u, v);
        // 6 mm 格子と描画三角形の補間差を吸収する。厚み以上の空隙は残す。
        const thickness = 0.0005;
        const inside = p.z > b - thickness && p.z < f + thickness;
        if (!inside) continue;
        // 首周り・腰の屈曲・真横の輪郭へは押し戻しを伝えない。
        const waist = tucked ? smoothstep(rest.getY(i), 0.752, 0.775) : smoothstep(p.y, -0.45, -0.375);
        // 襟ぐりと同じ高さで接触を切ると、挙手で鎖骨、お辞儀で肩甲骨が布を通り抜ける。
        // 袖ぐりは袖側で整えるため、身頃の押し戻しを肩先まで広げない。
        const shoulder = tucked ? 1 - smoothstep(Math.abs(p.x), 0.092, 0.128) : 0;
        const collar = MathUtils.lerp(smoothstep(p.y, -0.085, -0.032), smoothstep(p.y, -0.018, shoulderTop), shoulder);
        const gain = smoothstep(f - b, 0.04, 0.08) * waist * (1 - collar);
        const d = f - p.z < p.z - b ? f + thickness - p.z : b - thickness - p.z;
        const push = Math.sign(d) * Math.min(0.018, Math.abs(d) + 0.0005 * smoothstep(Math.abs(d), 0, 0.001)) * gain;
        if (!push) continue;
        const m = inverse.elements;
        for (let j = 0; j < 16; j++) m[j] = base.elements[j] * (1 - t) + tip.elements[j] * t;
        inverse.invert();
        position.setXYZ(i, local.x + push * m[8], local.y + push * m[9], local.z + push * m[10]);
        moved = true;
      }
      if (moved) {
        position.needsUpdate = true;
      }
    }
  };
}

// スラックスの腰には立位で平均した法線が既にある。着席姿勢の折れ目で
// 上書きすると、脚を伸ばしても股上に深いV字の陰が残る。裾は毎フレーム更新する。
function fittedNormals(mesh: SkinnedMesh) {
  const update = changedClothNormals(mesh.geometry);
  const { _hip: hip, normal } = mesh.geometry.attributes;
  if (!hip) return update;
  const seat: number[] = [];
  for (let i = 0; i < hip.count; i++) {
    const aligned = hip.getX(i) > 0 || hip.getY(i) > 0;
    if (aligned) seat.push(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  }
  return () => {
    update();
    for (let j = 0; j < seat.length; j += 4) normal.setXYZ(seat[j], seat[j + 1], seat[j + 2], seat[j + 3]);
  };
}

export function layerContact(body: Group, role: Person, pelvis: Bone, hip: Vector3) {
  const nodes = body.children.filter((m): m is SkinnedMesh => m instanceof SkinnedMesh);
  const skeleton = nodes[0].skeleton;
  const palette = skeleton.bones.map(() => new Matrix4());
  const inverse = new Matrix4(),
    root = new Matrix4();
  const center = hip.clone();
  center.z += role === "AD" ? 0.026 : -0.014;
  const layers: Layer[] = [];
  for (const names of [
    ["BaseLayer"],
    ["Skirt", "Trousers", "StaffPants"],
    ["Shirt", "Blouse"],
    ["SuitM", "JacketF", "StaffShirt"],
  ]) {
    const mesh = nodes.find(n => names.includes(n.name));
    if (mesh) layers.push(new Layer(mesh, center));
  }
  const inputs = layers.map((_, i) => layers.slice(0, i).map(layer => layer.bounds));
  const resolveTorso = torsoContact(nodes, hip);
  const shoulder = role === "AnchorM" ? jacketFit(nodes) : undefined;
  const finish = nodes
    .filter(
      mesh =>
        shirts.has(mesh.name) || mesh.name.includes("Sleeve") || ["Skirt", "Trousers", "StaffPants"].includes(mesh.name)
    )
    .map(fittedNormals);
  const torso = skeleton.getBoneByName("Torso")!;
  return () => {
    pelvis.updateWorldMatrix(true, true);
    root.makeTranslation(hip.x, hip.y, hip.z).multiply(inverse.copy(pelvis.matrixWorld).invert());
    skeleton.bones.forEach((bone, i) => {
      palette[i].multiplyMatrices(root, bone.matrixWorld).multiply(skeleton.boneInverses[i]);
    });
    layers.forEach((layer, i) => layer.resolve(center, palette, inputs[i], i === layers.length - 1));
    root.copy(torso.matrixWorld).invert();
    skeleton.bones.forEach((bone, i) =>
      palette[i].multiplyMatrices(root, bone.matrixWorld).multiply(skeleton.boneInverses[i])
    );
    resolveTorso(palette);
    shoulder?.(palette);
    for (const update of finish) update();
  };
}
