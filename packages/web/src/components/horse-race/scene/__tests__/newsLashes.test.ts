import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expect, it } from "vitest";
import { expandNormals } from "../models";
import { NewsHead } from "../newsHead";
import { modelBytes } from "./modelBytes";

async function load(name: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return expandNormals(await loader.parseAsync(await modelBytes("news-" + name + ".glb"), ""));
}

it("圧縮後の3人のまつ毛は左右のまぶたに沿い、視線とまばたきで閉じる", async () => {
  const [anchors, ad, equipment] = await Promise.all([load("anchors"), load("ad"), load("equipment")]);
  for (const role of ["AnchorM", "AnchorF", "AD"] as const) {
    const human = role === "AD" ? ad : anchors;
    const surface = new THREE.MeshBasicMaterial();
    surface.userData.gaze = new THREE.Vector2();
    const head = new NewsHead({ human, equipment, wardrobe: equipment }, role, new THREE.Vector3(), () => surface);
    const face = head.getObjectByName("Face") as THREE.Mesh;
    const lashes = head.getObjectByName("Lashes") as THREE.Mesh;
    const source = lashes.geometry;
    const pos = source.getAttribute("position");
    const blink = source.morphAttributes.position![face.morphTargetDictionary!.Blink];
    const extent = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    expect(extent.min.x).toBeLessThan(-0.04);
    expect(extent.max.x).toBeGreaterThan(0.04);
    expect(extent.max.x).toBeLessThan(0.052);
    expect(extent.min.z).toBeGreaterThan(0.073);
    expect(pos.count).toBeGreaterThan(1200);
    expect(Math.min(...Array.from({ length: blink.count }, (_, i) => blink.getY(i)))).toBeLessThan(-0.007);
    expect(lashes.morphTargetInfluences).toBe(face.morphTargetInfluences);
    head.setGaze(0, 1.65);
    const closure = face.morphTargetInfluences![face.morphTargetDictionary!.Blink];
    expect(closure).toBeGreaterThan(0.32);
    expect(closure).toBeLessThan(0.66);
    head.setExpression(0.2, 1, 0.6);
    expect(lashes.morphTargetInfluences![face.morphTargetDictionary!.Blink]).toBe(1);
    head.setExpression(0, 0);
    const at = head.position.clone().add(new THREE.Vector3(0, 0.1, 4));
    head.rotation.y = 0.22;
    head.lookToCamera(at, 0, 0, 0, 0.22);
    expect(surface.userData.gaze.x).toBeLessThan(-0.32);
    head.rotation.y = -0.22;
    head.lookToCamera(at, 0, 0, 0, -0.22);
    expect(surface.userData.gaze.x).toBeGreaterThan(0.32);
    head.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    surface.dispose();
  }
});
