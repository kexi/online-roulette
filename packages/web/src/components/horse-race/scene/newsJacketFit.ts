import { MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";

const { smoothstep } = MathUtils;
// 左右の肩に別々の断面を割り当てる。前後に回る角度は約6度刻み。
const columns = 23,
  rows = 50;
const dx = 0.0085,
  dTheta = 0.108;
const seamSpan = 0.024,
  gussetSpan = 0.057;

function interpolate(field: Float32Array, k: number, u: number, v: number) {
  return (
    (field[k] * (1 - u) + field[k + 1] * u) * (1 - v) + (field[k + columns] * (1 - u) + field[k + columns + 1] * u) * v
  );
}

// 身頃と袖山の表面を胸の座標で重ねる。正面からの深度だけでは
// 肩の上端・背中側に角が残るので、肩を一周する断面上の距離を使う。
function shoulderPatch(mesh: SkinnedMesh, sleeve: boolean) {
  const { position, restPosition: rest, _cloth: cut, uv, skinIndex, skinWeight } = mesh.geometry.attributes;
  const samples = [];
  for (let i = 0; i < position.count; i++) {
    const shoulder = sleeve
      ? uv.getY(i) < 0.301
      : cut.getZ(i) === 0 && Math.abs(rest.getX(i)) > 0.063 && rest.getY(i) > 0.965;
    if (!shoulder) continue;
    // 前身頃の襟芯は腕ではなく首まわりに留まる。袖に引かれて
    // 身頃だけが立ち上がると、ラペルの刻みを内側から突き抜ける。
    const canvas = sleeve
      ? 0
      : smoothstep(rest.getZ(i), -0.002, 0.031) * (1 - smoothstep(Math.abs(rest.getX(i)), 0.109, 0.146));
    samples.push({
      i,
      freedom: 1 - 0.87 * canvas,
      a: skinIndex.getX(i),
      b: skinIndex.getY(i),
      t: skinWeight.getY(i),
      k: 0,
      u: 0,
      v: 0,
      r: 0,
      gain: 0,
      x: 0,
      y: 0,
      z: 0,
    });
  }
  const surface = new Float32Array(columns * rows * 2),
    weights = new Float32Array(surface.length);
  const p = new Vector3(),
    q = new Vector3();
  const add = (k: number, r: number, w: number) => {
    weights[k] += w;
    surface[k] += r * w;
  };
  const panel = samples;
  return {
    measure(palette: Matrix4[], spread?: number[]) {
      surface.fill(0);
      weights.fill(0);
      for (const s of panel) {
        s.gain = 0;
        const { i, a, b, t } = s;
        p.fromBufferAttribute(position, i);
        q.copy(p).applyMatrix4(palette[b]);
        p.applyMatrix4(palette[a]).lerp(q, t);
        const x = Math.abs(p.x);
        // 横へ開いた脇は肩断面の裏に隠れる。袖下と身頃を斜め45度の
        // 断面で測り直し、脇の底だけに丸みをつける。
        const open = spread?.[p.x > 0 ? 1 : 0];
        const gain =
          open === undefined
            ? smoothstep(x, 0.066, 0.103) * (1 - smoothstep(x, 0.168, 0.216)) * smoothstep(p.y, -0.094, -0.032)
            : open *
              smoothstep(x, 0.113, 0.153) *
              (1 - smoothstep(x, 0.225, 0.265)) *
              smoothstep(p.y, -0.154, -0.099) *
              (1 - smoothstep(p.y, -0.009, 0.038)) *
              (1 - smoothstep(Math.abs(p.z), 0.028, 0.066));
        if (!gain) continue;
        const y = spread ? (x - p.y) * Math.SQRT1_2 - 0.071 : p.y + 0.03,
          z = spread ? p.z - 0.005 : p.z + 0.005;
        const u = spread ? (x + p.y - 0.016) / 0.012 : (x - 0.05) / dx,
          v = rows / 2 + Math.atan2(z, y) / (spread ? 0.145 : dTheta);
        const outside = u < 0 || u >= columns - 1 || v < 2 || v > rows - 3;
        if (outside) continue;
        const r = Math.sqrt(y * y + z * z);
        const nearAxis = r < 0.023;
        if (nearAxis) continue;
        s.gain = spread ? gain * smoothstep(y, -0.018, 0.026) * 0.67 : gain * 0.77 * s.freedom;
        s.r = r;
        s.x = spread ? (Math.sign(p.x) * Math.SQRT1_2 * y) / r : 0;
        s.y = spread ? (-Math.SQRT1_2 * y) / r : y / r;
        s.z = z / r;
        const left = Math.floor(u),
          bottom = Math.floor(v);
        const k = left + columns * (bottom + (p.x > 0 ? rows : 0));
        const du = u - left,
          dv = v - bottom;
        s.k = k;
        s.u = du;
        s.v = dv;
        add(k, r, (1 - du) * (1 - dv));
        add(k + 1, r, du * (1 - dv));
        add(k + columns, r, (1 - du) * dv);
        add(k + columns + 1, r, du * dv);
      }
    },
    surface,
    weights,
    curve(other: { surface: Float32Array; weights: Float32Array }, palette: Matrix4[], span = seamSpan) {
      for (const s of panel) {
        if (!s.gain) continue;
        const { k, u, v, a, b, t } = s;
        const w = interpolate(other.weights, k, u, v);
        const empty = w === 0;
        if (empty) continue;
        const d = s.r - interpolate(other.surface, k, u, v) / w;
        const separate = Math.abs(d) >= span;
        if (separate) continue;
        // 完全に一体化すると縫い目が消える。半径差が小さい部分でだけ
        // 大きい方へ滑らかに近づけ、奥の生地は表まで引き上げない。
        const arc = ((span - d) ** 2 / (4 * span)) * (1 - smoothstep(-d, 0.002, span));
        const lift = arc * s.gain * smoothstep(w, 0, 0.46);
        const m = palette[a].elements,
          n = palette[b].elements;
        // 鎖骨のウェイトを反映した法線を型紙の座標に戻す。
        q.set(
          s.x * (m[0] + (n[0] - m[0]) * t) + s.y * (m[1] + (n[1] - m[1]) * t) + s.z * (m[2] + (n[2] - m[2]) * t),
          s.x * (m[4] + (n[4] - m[4]) * t) + s.y * (m[5] + (n[5] - m[5]) * t) + s.z * (m[6] + (n[6] - m[6]) * t),
          s.x * (m[8] + (n[8] - m[8]) * t) + s.y * (m[9] + (n[9] - m[9]) * t) + s.z * (m[10] + (n[10] - m[10]) * t)
        );
        p.fromBufferAttribute(position, s.i).addScaledVector(q, lift);
        position.setXYZ(s.i, p.x, p.y, p.z);
      }
      position.needsUpdate = true;
    },
  };
}

export function jacketFit(nodes: SkinnedMesh[]) {
  const coat = nodes.find(n => n.name === "SuitM"),
    arm = nodes.find(n => n.name === "SleeveM");
  const missing = !coat || !arm;
  if (missing) return;
  const shell = shoulderPatch(coat, false),
    sleeve = shoulderPatch(arm, true);
  // 胸を傾けるダンスでも、上腕が体幹から離れた側だけ脇を開く。
  const joints = ["R", "L"].map(side => {
    const shoulder = arm.skeleton.getBoneByName("Shoulder" + side)!;
    const elbow = arm.skeleton.getBoneByName("Elbow" + side)!;
    return { index: arm.skeleton.bones.indexOf(shoulder), bone: elbow.position };
  });
  const axis = new Vector3();
  const spread = [0, 0];
  return (palette: Matrix4[]) => {
    shell.measure(palette);
    sleeve.measure(palette);
    shell.curve(sleeve, palette);
    sleeve.curve(shell, palette);
    for (let i = 0; i < 2; i++) {
      const { index, bone } = joints[i];
      axis.copy(bone).transformDirection(palette[index]);
      spread[i] = smoothstep(Math.abs(axis.x), 0.32, 0.78) * smoothstep(axis.y, -0.69, -0.11);
    }
    const closed = spread[0] === 0 && spread[1] === 0;
    if (closed) return;
    shell.measure(palette, spread);
    sleeve.measure(palette, spread);
    shell.curve(sleeve, palette, gussetSpan);
    sleeve.curve(shell, palette, gussetSpan);
  };
}
