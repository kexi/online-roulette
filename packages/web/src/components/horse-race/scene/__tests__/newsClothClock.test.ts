import { expect, it } from "vitest";
import { neutral, sampleAction } from "../newsActions";
import { ClothClock } from "../newsClothClock";
import { studioAir } from "../newsWind";

it.each([30, 40, 60, 90, 120])("%i fps でも静かな着席時の布は経過時間を捨てず毎秒30回進む", fps => {
  const clock = new ClothClock(false);
  clock.sample(0, neutral, studioAir, false);
  const steps = Array.from({ length: fps }, () => clock.sample(1 / fps, neutral, studioAir, false)).filter(
    step => step !== undefined
  );
  expect(steps).toHaveLength(30);
  expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(1);
});

it("二人を同じコマに集中させず、寄りから戻った最初の姿勢は必ず解く", () => {
  const clocks = [new ClothClock(false), new ClothClock(true)];
  for (const clock of clocks) clock.sample(0, neutral, studioAir, false);
  for (let frame = 0; frame < 60; frame++) {
    const steps = clocks.map(clock => clock.sample(1 / 60, neutral, studioAir, false));
    expect(steps.filter(Boolean)).toHaveLength(1);
  }
  for (const clock of clocks) {
    clock.reset();
    expect(clock.sample(1 / 60, neutral, studioAir, false)).toBe(1 / 60);
  }
});

it("歩き、挙手、強風、カンペの持ち替え、シークは待たずに姿勢を更新する", () => {
  const clock = new ClothClock(false);
  clock.sample(0, neutral, studioAir, false);
  expect(clock.sample(1 / 120, neutral, studioAir, true)).toBeDefined();
  expect(clock.sample(1 / 120, neutral, { ...studioAir, speed: 3 }, true)).toBeDefined();
  for (const action of ["walk", "raise"] as const) {
    expect(clock.sample(1 / 120, neutral, studioAir, false)).toBeDefined();
    expect(clock.sample(1 / 120, sampleAction(action, 1), studioAir, false)).toBeDefined();
  }
  expect(clock.sample(0, neutral, studioAir, false)).toBeDefined();
});
