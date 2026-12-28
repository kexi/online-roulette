import {
  Camera,
  Material,
  Mesh,
  Scene,
  ShaderLib,
  type WebGLRenderer,
  Matrix4,
  Ray,
  SkinnedMesh,
  Triangle,
  Vector3,
} from "three";
import { Octree } from "three/examples/jsm/math/Octree.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sampleActors } from "../../../../../tools/newsSampleActors";
import { neutral, sampleAction, type NewsPose } from "../newsActions";

type Cast = Awaited<ReturnType<typeof sampleActors>>;
type Actor = Cast["actors"][number];
let cast: Cast;
beforeAll(async () => {
  cast = await sampleActors();
});
afterAll(() => cast.dispose());

function skinAt(actor: Actor, pose: NewsPose) {
  actor.update(1 / 30, pose);
  actor.group.updateMatrixWorld(true);
  return actor.group.getObjectByName("Skin") as SkinnedMesh;
}

const paperY = 0.82675;

it("読み上げとお辞儀で原稿に指腹が残り、どちらの前腕も天板の下に潜らない", () => {
  for (const [i, name] of ["SleeveM", "StudioBlouse"].entries()) {
    const actor = cast.actors[i];
    const sleeve = actor.group.getObjectByName(name) as SkinnedMesh;
    for (const action of ["program", "read", "bow", "turn"] as const) {
      const skin = skinAt(actor, sampleAction(action, 1.6));
      const { uv1 } = skin.geometry.attributes;
      const p = new Vector3();
      const gaps = Array<number>(10).fill(Infinity);
      for (let k = 0; k < uv1.count; k++) {
        const part = uv1.getX(k);
        const hand = part !== 0;
        if (!hand) continue;
        skin.getVertexPosition(k, p).applyMatrix4(skin.matrixWorld);
        const id = (part > 0 ? 5 : 0) + Math.ceil(Math.abs(part) / 3) - 1;
        gaps[id] = Math.min(gaps[id], p.y - paperY);
      }
      expect(Math.min(...gaps), action).toBeGreaterThanOrEqual(0);
      // 男性は下の右手、女性は両手のそれぞれの指腹で原稿を押さえる。
      const touching = i === 0 ? gaps.slice(0, 5) : gaps;
      expect(Math.max(...touching), action).toBeLessThan(0.0015);
      const bottom = [Infinity, Infinity];
      const { uv, _cloth: cut } = sleeve.geometry.attributes;
      for (let k = 0; k < uv.count; ++k) {
        const forearm = uv.getY(k) > 0.42 && (i === 0 || cut.getY(k) !== 0);
        if (!forearm) continue;
        sleeve.getVertexPosition(k, p).applyMatrix4(sleeve.matrixWorld);
        const behindDesk = p.z < -0.43;
        if (behindDesk) continue;
        const side = p.x > actor.group.position.x ? 1 : 0;
        bottom[side] = Math.min(bottom[side], p.y);
      }
      expect(Math.min(...bottom), action).toBeGreaterThanOrEqual(0.8199);
      expect(Math.max(...bottom), action).toBeLessThan(0.839);
    }
  }
});

it("男性の左親指と人差し指が右手の甲に沿い、挙手の始めも交差しない", () => {
  const [main] = cast.actors;
  for (const raise of [0, 0.05, 0.1]) {
    const skin = skinAt(main, { ...neutral, raise });
    const { uv1 } = skin.geometry.attributes;
    const vertices = Array.from({ length: uv1.count }, (_, i) =>
      skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld)
    );
    const right = new Octree();
    const faces = skin.geometry.index!.array;
    for (let k = 0; k < faces.length; k += 3) {
      const a = faces[k],
        b = faces[k + 1],
        c = faces[k + 2];
      const lower = uv1.getX(a) < 0 && uv1.getX(b) < 0 && uv1.getX(c) < 0;
      if (lower) right.addTriangle(new Triangle(vertices[a], vertices[b], vertices[c]));
    }
    right.build();
    const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
    const gaps = Array<number>(5).fill(Infinity);
    for (const [k, p] of vertices.entries()) {
      const finger = Math.ceil(uv1.getX(k) / 3) - 1;
      const upper = finger >= 0;
      if (!upper) continue;
      ray.origin.set(p.x, 1.1, p.z);
      const hit = right.rayIntersect(ray);
      if (hit) gaps[finger] = Math.min(gaps[finger], p.y - hit.position.y);
    }
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(-0.00005);
    const resting = raise === 0;
    if (resting) expect(Math.max(...gaps.slice(0, 3))).toBeLessThan(0.001);
  }
});

function cardGaps(actor: Actor, pose: NewsPose) {
  const skin = skinAt(actor, pose);
  const { uv1 } = skin.geometry.attributes;
  const card = actor.group.getObjectByName(actor.group.name + "_Card")!;
  const crew = actor.group.name === "AD";
  const frame = new Matrix4()
    .makeRotationX(crew ? Math.PI / 18 : 0)
    .multiply(card.matrixWorld.clone().invert())
    .multiply(skin.matrixWorld);
  const p = new Vector3();
  const gaps = Array<number>(10).fill(Infinity);
  for (let k = 0; k < uv1.count; k++) {
    const digit = uv1.getX(k);
    if (!digit) continue;
    skin.getVertexPosition(k, p).applyMatrix4(frame);
    const onPage = Math.abs(p.x) < 0.2 && Math.abs(p.y) < 0.15;
    if (!onPage) continue;
    const finger = Math.ceil(Math.abs(digit) / 3) - 1;
    const gap = finger === 0 ? -0.0155 - p.z : p.z;
    const id = (digit > 0 ? 5 : 0) + finger;
    gaps[id] = Math.min(gaps[id], gap);
  }
  return gaps;
}

it("3人ともカンペを上下しても両親指は裏表紙、ほかの8指は紙面に接する", () => {
  for (const actor of cast.actors) {
    for (const t of [0, 0.64, 1.3, 2.53]) {
      const gaps = cardGaps(actor, sampleAction("cue", t));
      expect(Math.min(...gaps), actor.group.name).toBeGreaterThanOrEqual(0);
      expect(Math.max(...gaps), actor.group.name).toBeLessThan(0.0004);
    }
  }
});

it("ADが左手を離す途中でカンペに指がめり込まず、右手は残る", () => {
  const crew = cast.actors[2];
  for (const raise of [0.04, 0.11, 0.16, 0.25, 0.73]) {
    const gaps = cardGaps(crew, { ...neutral, raise });
    expect(Math.min(...gaps), String(raise)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...gaps.slice(0, 5))).toBeLessThan(0.0004);
  }
});

it("着席、カンペ、挙手、水平挙上で親指の付け根とADの肘に鋭い折り返しがない", () => {
  for (const actor of cast.actors) {
    for (const action of ["program", "cue", "raise", "tpose"] as const) {
      const skin = skinAt(actor, sampleAction(action, 1.34, actor.group.name === "AD"));
      const { uv1 } = skin.geometry.attributes;
      const faces = skin.geometry.index!.array;
      const points = Array.from({ length: uv1.count }, (_, i) => skin.getVertexPosition(i, new Vector3()));
      const edges = new Map<number, Vector3>();
      let worst = 1;
      for (let k = 0; k < faces.length; k += 3) {
        const a = faces[k],
          b = faces[k + 1],
          c = faces[k + 2];
        const normal = Triangle.getNormal(points[a], points[b], points[c], new Vector3());
        for (let j = 0; j < 3; j++) {
          const p = faces[k + j],
            q = faces[k + ((j + 1) % 3)];
          const key = Math.min(p, q) * uv1.count + Math.max(p, q);
          const other = edges.get(key);
          if (other) worst = Math.min(worst, normal.dot(other));
          else edges.set(key, normal);
        }
      }
      expect(worst, actor.group.name + action).toBeGreaterThan(-0.25);
    }
  }
});

it("ADの小指球から前腕へ続く輪郭に深いV字のくぼみがない", () => {
  const actor = cast.actors[2];
  const skin = skinAt(actor, sampleAction("program", 1.32, true));
  const points = Array.from({ length: skin.geometry.attributes.position.count }, (_, i) =>
    skin.getVertexPosition(i, new Vector3()).applyMatrix4(skin.matrixWorld)
  );
  const faces = skin.geometry.index!.array;
  for (const side of ["L", "R"]) {
    const joint = (name: string) => skin.skeleton.getBoneByName(name + side)!.getWorldPosition(new Vector3());
    const wrist = joint("Wrist");
    const forearm = joint("Elbow").sub(wrist).normalize();
    const outward = joint("Little1").sub(wrist).projectOnPlane(forearm).normalize();
    const ray = new Ray(new Vector3(), outward);
    const hit = new Vector3();
    function radius(mm: number) {
      ray.origin.copy(wrist).addScaledVector(forearm, mm / 1000);
      let nearest = Infinity;
      for (let i = 0; i < faces.length; i += 3) {
        const a = points[faces[i]],
          b = points[faces[i + 1]],
          c = points[faces[i + 2]];
        const crossing = ray.intersectTriangle(a, b, c, false, hit);
        if (crossing) nearest = Math.min(nearest, ray.origin.distanceTo(hit));
      }
      expect(nearest).toBeLessThan(0.045);
      return nearest;
    }
    const chord = (radius(5) + radius(35)) * 0.5;
    expect(chord - radius(20), side).toBeLessThan(0.002);
  }
});

it("カンペの表紙と裏表紙の影は3人それぞれの実際の指腹に追従する", () => {
  const renderer = {} as WebGLRenderer;
  const scene = new Scene(),
    camera = new Camera();
  for (const actor of cast.actors) {
    const cue = sampleAction("cue", 1.31);
    const distances = cardGaps(actor, cue);
    const card = actor.group.getObjectByName(actor.group.name + "_Card")!;
    for (const side of ["CuePage", "CueCover"]) {
      const mesh = card.getObjectByName(side) as Mesh;
      const mat = mesh.material as Material;
      const shader = { ...ShaderLib.standard, uniforms: {} } as Parameters<typeof mat.onBeforeCompile>[0];
      mat.onBeforeCompile(shader, renderer);
      mat.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh, actor.group);
      const pads = shader.uniforms.uPads.value as Vector3[];
      const thumb = side === "CueCover";
      const expected = distances.filter((_, i) => (i % 5 === 0) === thumb);
      expect(pads).toHaveLength(expected.length);
      for (const [i, pad] of pads.entries()) {
        expect(pad.z).toBeCloseTo(1000 * card.scale.x * expected[i], 3);
      }
    }
  }
});
