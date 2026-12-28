import { expect, it, vi } from "vitest";
import { Mesh, PerspectiveCamera, Scene, WebGLRenderTarget, type WebGLRenderer } from "three";
import { PlanarReflection } from "../newsMaterials";

const camera = new PerspectiveCamera(22, 16 / 9, 0.05, 60);
camera.position.set(0, 1.5, 4.4);
camera.lookAt(0, 1.2, -0.6);
camera.updateMatrixWorld();

function fixture() {
  const floor = new Mesh(),
    top = new Mesh();
  top.visible = false;
  const previous = new WebGLRenderTarget();
  const heights: number[] = [];
  const renderer = {
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => previous,
    setRenderTarget: vi.fn(),
    clear: vi.fn(),
    render: vi.fn((_scene: Scene, mirror: PerspectiveCamera) => {
      heights.push(mirror.position.y);
      expect(floor.visible || top.visible).toBe(false);
    }),
  };
  const reflection = new PlanarReflection(0.08);
  const perform = (y?: number) =>
    reflection.render(renderer as unknown as WebGLRenderer, new Scene(), camera, [floor, top], y);
  return { floor, top, previous, renderer, heights, reflection, perform };
}

it("同じ描画先を天板と床で使い、現在の水平面にだけ映り込みを渡す", () => {
  const { perform, reflection, heights, top, floor } = fixture();
  const plane = reflection.uniforms.uReflectionHeight;
  perform(0.82);
  expect(plane.value).toBe(0.82);
  expect(heights[0]).toBeCloseTo(2 * 0.82 - 1.5);
  perform();
  expect(heights[1]).toBeCloseTo(2 * 0.08 - 1.5);
  expect(plane.value).toBe(0.08);
  expect(top.visible).toBe(false);
  expect(floor.visible).toBe(true);
  perform(1.7);
  expect(heights).toHaveLength(2);
  expect(plane.value).toBeLessThan(0);
  reflection.dispose();
});

it("反射の描画が中断されてもカメラの描画先・影・セットの表示が元に戻る", () => {
  const { perform, reflection, renderer, previous, floor, top } = fixture();
  renderer.render.mockImplementationOnce(() => {
    throw new Error("render stopped");
  });
  expect(() => perform(0.82)).toThrow("render stopped");
  expect(floor.visible).toBe(true);
  expect(top.visible).toBe(false);
  expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(previous);
  expect(renderer.shadowMap.autoUpdate).toBe(true);
  expect(reflection.uniforms.uReflectionHeight.value).toBeLessThan(0);
  reflection.dispose();
});
