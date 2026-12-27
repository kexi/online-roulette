import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { difference, pocketsAt } from "./boardHelpers";
import { chiLimit } from "./fairnessHelpers";

// 釘と強さが飾りではなく、どの口に入るかを本当に変えることの検証。何個で入るかは board.meaning.balls と board.meaning.nails で見る。

describe("meaning of the power", () => {
  it("lets the power decide which pocket is likely", () => {
    // 1 つのレイアウトだけの癖に見えないよう、釘を変えて足し合わせる
    const at = (power: number, seed: number) =>
      [5, 6, 7]
        .map(layout => pocketsAt(leanNails(createSeededRng(layout)), power, seed + layout, 40))
        .reduce((total, counts) => total.map((count, i) => count + counts[i]));
    const weak = at(0, 24);
    const strong = at(1, 34);
    expect(difference(weak, strong)).toBeGreaterThan(chiLimit(2) * 2);
    expect(weak[0]).toBeGreaterThan(weak[2]);
    expect(strong[2]).toBeGreaterThan(strong[0]);
  }, 60_000);
});
