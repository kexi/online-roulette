import { describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { BallKind } from "../../ball-game/tuning";
import { MAX_VOLLEY_BALLS, simulateVolley } from "../board";
import { leanNails, type NailBias, type NailLayout } from "../geometry";
import { chiLimit } from "./fairnessHelpers";

/** 同じ釘と強さで runs 回打って、入った口ごとに数える */
export const pocketsAt = (nails: NailLayout, power: number, seed: number, runs = 60, ball: BallKind = "steel") => {
  const rng = createSeededRng(seed);
  const counts = [0, 0, 0];
  for (let i = 0; i < runs; i++) {
    const volley = simulateVolley({ nails, power, ball, rng });
    if (volley) counts[volley.entry.pocket]++;
  }
  return counts;
};

/** 2 つの分布がどれだけ違うか（カイ二乗。同じ台なら chiLimit(2) をまず超えない） */
export const difference = (a: readonly number[], b: readonly number[]) =>
  a.reduce((total, count, i) => total + (count + b[i] > 0 ? (count - b[i]) ** 2 / (count + b[i]) : 0), 0);

/** a だけが甘い釘と b だけが甘い釘で、入りやすい口が本当に入れ替わること。並列に走らせるため、組ごとにファイルを分ける */
export const describeFavoured = (a: number, b: number) =>
  describe("meaning of the nails", () => {
    it(`favours pocket ${a} or pocket ${b}, whichever has the generous nails`, () => {
      const [first, second] = [a, b].map(favoured => {
        const bias = [0, 1, 2].map(pocket => (pocket === favoured ? 1 : -1));
        const counts = pocketsAt(leanNails(createSeededRng(1), bias), 0.4, 21 + favoured, 120);
        expect(counts[favoured]).toBe(Math.max(...counts));
        return counts;
      });
      expect(difference(first, second)).toBeGreaterThan(chiLimit(2));
    }, 60_000);
  });

/** 入るまでに要る球の数の平均。上限まで入らなかった回は、上限の数だけ要ったとみなす */
export const needed = (bias: NailBias, power: number, seed: number) => {
  const nails = leanNails(createSeededRng(6), bias);
  const rng = createSeededRng(seed);
  let balls = 0;
  for (let i = 0; i < 60; i++) {
    balls += (simulateVolley({ nails, power, ball: "steel", rng })?.entry.ball ?? MAX_VOLLEY_BALLS) + 1;
  }
  return balls / 60;
};
