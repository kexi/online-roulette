import { describe, expect, it } from "vitest";
import { needed } from "./boardHelpers";

// 強さが、何個で入るかを本当に変えることの検証。

describe("meaning of the power for the number of balls", () => {
  it("lets the power decide how many balls it takes", () => {
    const good = needed([1, -1, -1], 0, 26);
    const bad = needed([1, -1, -1], 1, 27);
    expect(good).toBeLessThan(45);
    expect(bad).toBeGreaterThan(good * 1.6);
    // 悪い強さでも、いつまでも入らないわけではない
    expect(bad).toBeLessThan(110);
  }, 60_000);
});
