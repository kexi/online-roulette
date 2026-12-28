import { MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";

const { smoothstep } = MathUtils;
// 左右の肩に別々の断面を割り当てる。前後に回る角度は約6度刻み。
const columns = 23,
  rows = 50;
const dx = 0.0085,
  dTheta = 0.108;
const span = 0.024;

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
    samples.push({
      i,
      a: skinIndex.getX(i),
      b: skinIndex.getY(i),
      t: skinWeight.getY(i),
      k: 0,
      u: 0,
      v: 0,
      r: 0,
      gain: 0,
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
    measure(palette: Matrix4[]) {
      surface.fill(0);
      weights.fill(0);
      for (const s of panel) {
        s.gain = 0;
        const { i, a, b, t } = s;
        p.fromBufferAttribute(position, i);
        q.copy(p).applyMatrix4(palette[b]);
        p.applyMatrix4(palette[a]).lerp(q, t);
        const x = Math.abs(p.x);
        const gain = smoothstep(x, 0.066, 0.103) * (1 - smoothstep(x, 0.168, 0.216)) * smoothstep(p.y, -0.094, -0.032);
        if (!gain) continue;
        const y = p.y + 0.03,
          z = p.z + 0.005;
        const u = (x - 0.05) / dx,
          v = rows / 2 + Math.atan2(z, y) / dTheta;
        const outside = u < 0 || u >= columns - 1 || v < 2 || v > rows - 3;
        if (outside) continue;
        const r = Math.sqrt(y * y + z * z);
        const nearAxis = r < 0.023;
        if (nearAxis) continue;
        s.gain = gain;
        s.r = r;
        s.y = y / r;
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
    curve(other: { surface: Float32Array; weights: Float32Array }, palette: Matrix4[]) {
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
        const lift = arc * s.gain * smoothstep(w, 0, 0.46) * 0.77;
        const m = palette[a].elements,
          n = palette[b].elements;
        // 鎖骨のウェイトを反映した法線を型紙の座標に戻す。
        q.set(
          s.y * (m[1] + (n[1] - m[1]) * t) + s.z * (m[2] + (n[2] - m[2]) * t),
          s.y * (m[5] + (n[5] - m[5]) * t) + s.z * (m[6] + (n[6] - m[6]) * t),
          s.y * (m[9] + (n[9] - m[9]) * t) + s.z * (m[10] + (n[10] - m[10]) * t)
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
  return (palette: Matrix4[]) => {
    shell.measure(palette);
    sleeve.measure(palette);
    shell.curve(sleeve, palette);
    sleeve.curve(shell, palette);
  };
}
