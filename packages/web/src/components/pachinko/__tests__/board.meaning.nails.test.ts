import { describe, expect, it } from "vitest";
import { needed } from "./boardHelpers";

// 釘が、何個で入るかを本当に変えることの検証。

describe("meaning of the nails for the number of balls", () => {
  it("lets the nails decide how many balls it takes", () => {
    // 3 つとも甘い・3 つとも渋い釘は本番では出ない。釘の癖そのものの効き目を見る
    const generous = needed([1, 1, 1], 0.5, 28);
    const stingy = needed([-1, -1, -1], 0.5, 29);
    expect(generous).toBeLessThan(30);
    expect(stingy).toBeGreaterThan(generous * 2.5);
  }, 60_000);
});
