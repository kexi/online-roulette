import { expect, it } from "vitest";
import {
  CustomBlending,
  DepthTexture,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";
import { fibers } from "../newsFibers";
import { NewsLens, studioCocScale } from "../newsLens";

it("寄りで背景のぼけが増し、焦点距離が決まらない間はぼかさない", () => {
  const radius = (height: number) => (studioCocScale(4.5, height) * 1080 * (7.5 - 4.5 - 0.15)) / 7.5;
  expect(radius(0.8)).toBeGreaterThan(6);
  expect(radius(0.8)).toBeLessThan(9);
  expect(radius(2.1)).toBeCloseTo(1.04, 1);
  expect(studioCocScale(0, 0)).toBe(0);
});

it("シーンと同じ深度で合焦させ、造形の検査ではピントの処理を切る", () => {
  const camera = new PerspectiveCamera(10, 16 / 9, 0.05, 60);
  const source = new WebGLRenderTarget(640, 360, { depthTexture: new DepthTexture(640, 360) });
  const lens = new NewsLens();
  camera.position.set(0.21, 1.45, 4.25);
  camera.lookAt(0, 1.2, -0.22);
  camera.updateMatrixWorld();
  lens.setCamera(camera, source, 4.5, false);
  expect(lens.uniforms.sceneDepth.value).toBe(source.depthTexture);
  expect(lens.uniforms.aperture.value).toBeGreaterThan(0);
  lens.setCamera(camera, source, 4.5, true);
  expect(lens.uniforms.aperture.value).toBe(0);
  source.dispose();
  lens.dispose();
});

it("重なった細い毛は背景の深度を上書きせず、透過率だけを掛け合わせる", () => {
  const fiber = fibers("AnchorF");
  expect(fiber.depthWrite).toBe(false);
  expect(fiber.blending).toBe(CustomBlending);
  expect(fiber.blendSrcAlpha).toBe(ZeroFactor);
  expect(fiber.blendDstAlpha).toBe(OneMinusSrcAlphaFactor);
  fiber.dispose();
});
