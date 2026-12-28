import * as THREE from "three";
import { expect, it } from "vitest";
import presenterPoints from "../../../../../tools/news/presenter_points.json";
import type { Person } from "../newsHead";
import { personMaterial } from "../newsPeopleMaterials";

const shirt = new THREE.Texture();
const skin = new THREE.Texture();
const views = new THREE.Texture();
const suiting = {
  albedo: new THREE.Texture(),
  normal: new THREE.Texture(),
  roughness: new THREE.Texture(),
  jacquard: new THREE.Texture(),
};
const detail = { hair: new THREE.Data3DTexture(), skin: new THREE.Data3DTexture(), wool: new THREE.Data3DTexture() };

function compile(role: Person, materialName: string) {
  const part = { materialName, geometry: new THREE.BufferGeometry(), color: new THREE.Color() };
  const material = personMaterial(role, part, { skin, views, shirt, suiting }, detail)!;
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return { material, ...shader };
}

it("keeps the shared photo exclusive to the main anchor's shirt", () => {
  const parts = [
    "Face",
    "Cornea",
    "HairF",
    "HairLocks",
    "Fibers",
    "Skin",
    "Shirt",
    "Blouse",
    "StudioBlouse",
    "JacketF",
    "Skirt",
  ];
  for (const part of parts) {
    const { uniforms, fragmentShader } = compile("AnchorF", part);
    expect(
      Object.values(uniforms).map(uniform => uniform.value),
      part
    ).not.toContain(shirt);
    expect(fragmentShader, part).not.toContain("uShirt");
  }
  expect(compile("AnchorM", "Shirt").uniforms.uShirt.value).toBe(shirt);
  expect(compile("AnchorM", "ShirtSleeve").uniforms.uShirt).toBeUndefined();
});

it("matches the sheen across the black tee's sleeves without borrowing the skirt's weave", () => {
  const torso = compile("AD", "StaffShirt");
  const arm = compile("AD", "StaffSleeve");
  const skirt = compile("AnchorF", "Skirt");
  const body = torso.material as THREE.MeshPhysicalMaterial;
  const sleeve = arm.material as THREE.MeshPhysicalMaterial;
  expect(body.sheen).toBeGreaterThan(0);
  expect(sleeve.sheen).toBe(body.sheen);
  expect(sleeve.sheenRoughness).toBe(body.sheenRoughness);
  expect(sleeve.roughness).toBe(body.roughness);
  expect(skirt.uniforms.uJacquard.value).toBe(suiting.jacquard);
  expect(torso.uniforms.uJacquard).toBeUndefined();
  expect(arm.uniforms.uJacquard).toBeUndefined();
});

it("registers face, iris, hair and measured facial features to the same film crop", () => {
  for (const part of ["Face", "HairF", "HairLocks", "Skin"]) {
    const { uniforms } = compile("AnchorF", part);
    expect(uniforms.uSkinMap.value).toBe(skin);
    expect(uniforms.uViews.value).toBe(views);
    expect(uniforms.uClose.value.toArray().slice(0, 3)).toEqual([430, 477, 3.17]);
  }
  const cornea = compile("AnchorF", "Cornea").material as THREE.MeshPhysicalMaterial;
  expect(cornea.map).toBe(skin);
  const features = compile("AnchorF", "Face").uniforms.uFilmFeatures.value as THREE.Vector4[];
  for (const [index, left, right] of [
    [0, 39, 42],
    [3, 36, 45],
    [6, 21, 22],
    [10, 17, 26],
    [11, 31, 35],
    [12, 48, 54],
    [13, 8, 8],
  ]) {
    const { x, y, z, w } = features[index];
    expect(430 - x * 3.17).toBeCloseTo(presenterPoints[left][0]);
    expect(477 - y * 3.17).toBeCloseTo(presenterPoints[left][1]);
    expect(430 + z * 3.17).toBeCloseTo(presenterPoints[right][0]);
    expect(477 - w * 3.17).toBeCloseTo(presenterPoints[right][1]);
  }
});
