import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expect, it } from "vitest";
import { expandNormals } from "../models";
import { followLips, oralMaterial } from "../newsMouth";
import { NewsHead } from "../newsHead";
import { modelBytes } from "./modelBytes";

async function load(name: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return expandNormals(await loader.parseAsync(await modelBytes("news-" + name + ".glb"), ""));
}

it("3人の上歯列は発音で移動せず、下歯列と舌はそれぞれ動く", async () => {
  const [anchors, ad, equipment] = await Promise.all([load("anchors"), load("ad"), load("equipment")]);
  const texture = new THREE.Data3DTexture();
  for (const role of ["AnchorM", "AnchorF", "AD"] as const) {
    const human = role === "AD" ? ad : anchors;
    const enamel = oralMaterial(role, true, texture);
    const mouth = oralMaterial(role, false, texture);
    const basic = new THREE.MeshBasicMaterial();
    const head = new NewsHead({ human, equipment, wardrobe: equipment }, role, new THREE.Vector3(), part =>
      part.materialName === "Teeth" ? enamel : part.materialName === "MouthInner" ? mouth : basic
    );
    const face = head.getObjectByName("Face") as THREE.Mesh;
    const teeth = head.getObjectByName("Teeth") as THREE.Mesh;
    const inside = head.getObjectByName("MouthInner") as THREE.Mesh;
    const { uv1, uv } = teeth.geometry.attributes;
    const deltas = teeth.geometry.morphAttributes.position!;
    const targets = teeth.morphTargetDictionary!;
    const upper = new Set<number>();
    const lower = new Set<number>();
    let fixed = 0,
      dropped = 0;
    for (let i = 0; i < uv1.count; i++) {
      const station = Math.floor(16 * uv.getX(i));
      const tooth = uv1.getY(i);
      const maxilla = tooth > 0;
      if (maxilla) {
        upper.add(station);
        for (const delta of deltas)
          fixed = Math.max(fixed, Math.abs(delta.getX(i)), Math.abs(delta.getY(i)), Math.abs(delta.getZ(i)));
      } else if (tooth < 0) {
        lower.add(station);
        dropped = Math.max(dropped, -deltas[targets.Speech].getY(i));
      }
    }
    expect(upper.size).toBe(16);
    expect(lower.size).toBe(16);
    expect(fixed).toBeLessThan(0.00001);
    expect(dropped).toBeGreaterThan(0.007);
    const tip = inside.geometry.morphAttributes.position![targets.Tongue];
    const lift = Array.from({ length: tip.count }, (_, i) => tip.getY(i));
    expect(Math.max(...lift)).toBeGreaterThan(0.007);

    const update = followLips(face, teeth, inside)!;
    const margin = enamel.userData.occlusion as THREE.Vector4[];
    expect(mouth.userData.occlusion).toBe(margin);
    const gap = (i: number) => margin[i].x - margin[i].z;
    head.setExpression(0, 0);
    update();
    expect(Math.abs(gap(4))).toBeLessThan(0.6);
    head.setExpression(0.65, 0, 0.13, { tongue: 0.7, reveal: 0.36 });
    update();
    expect(inside.morphTargetInfluences![targets.Tongue]).toBeCloseTo(0.7);
    expect(gap(4)).toBeGreaterThan(4.2);
    expect(gap(4)).toBeLessThan(12);
    expect(gap(1)).toBeLessThan(0.73 * gap(4));
    expect(gap(7)).toBeLessThan(0.73 * gap(4));
    const open = margin.map(row => row.toArray());
    head.setExpression(0.65, 1, 0.13, { tongue: 0.7, reveal: 0.36 });
    update();
    // 閉眼のときだけ頬の力が弱まるが、口の影を動かすほど接触点がずれない。
    const drift = margin.flatMap((row, i) => row.toArray().map((value, j) => Math.abs(value - open[i][j])));
    expect(Math.max(...drift)).toBeLessThan(0.02);
    // 「お」は「あ」と同じ顎の開きでも、両端だけが閉じて縦に丸くなる。
    head.setExpression(0.65, 0, 0.13, { lips: 0.8, reveal: 0.36 });
    update();
    expect(gap(4)).toBeGreaterThan(7);
    expect(Math.max(gap(2), gap(6))).toBeLessThan(0.3 * gap(4));
    expect(Math.min(gap(2), gap(6))).toBeGreaterThan(-0.8);
    head.setExpression(0, 0, 0.1, { lips: 0.72 });
    update();
    expect(Math.abs(gap(4))).toBeLessThan(0.6);
    head.setExpression(0, 0);
    update();
    expect(Math.abs(gap(4))).toBeLessThan(0.6);
    head.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    enamel.dispose();
    mouth.dispose();
    basic.dispose();
  }
  texture.dispose();
});
