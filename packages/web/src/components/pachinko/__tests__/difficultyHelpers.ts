import { beforeAll, describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import type { BallKind } from "../../ball-game/tuning";
import { FIRE_INTERVAL, MAX_VOLLEY_BALLS, simulateVolley } from "../board";
import { leanNails, POCKETS } from "../geometry";

const quantile = (values: readonly number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(p * values.length))];

/** 捨てる打ち出しの割合の上限 */
const DISCARD_LIMIT = 0.01;
/**
 * 割合がちょうど上限の台で runs 回遊んだとき、捨てる回数がこれを超える確率は 2% より小さい（二項分布）。
 * 数百回では 1% の手前か先かは決められないので、上限より多いと言い切れる回数だけを落とす
 */
const mostDiscards = (runs: number) => {
  let term = (1 - DISCARD_LIMIT) ** runs;
  let within = term;
  let count = 0;
  while (within < 0.98) {
    term *= ((runs - count) / (count + 1)) * (DISCARD_LIMIT / (1 - DISCARD_LIMIT));
    within += term;
    count++;
  }
  return count;
};

interface Expected {
  runs: number;
  seed: number;
  /** 1 回の入賞に要る球の数の平均 */
  balls: readonly [min: number, max: number];
  /** 打ち始めから入賞まで（秒） */
  median: readonly [min: number, max: number];
  late: readonly [min: number, max: number];
}

/**
 * 盤面の渋さ。釘と強さを毎回変えて、球の種類ごとに範囲で固定する。
 * 口のまわりの釘を少し動かすだけで何倍も変わるので、見た目だけの変更のつもりで難しさを変えないための検証
 */
export const describeDifficulty = (ball: BallKind, { runs, seed, balls, median, late }: Expected) =>
  describe(`difficulty of the board (${ball} ball)`, () => {
    const needed: number[] = [];
    const times: number[] = [];
    const pockets = POCKETS.map(() => 0);

    beforeAll(() => {
      const rng = createSeededRng(seed);
      for (let i = 0; i < runs; i++) {
        const volley = simulateVolley({ nails: leanNails(rng), power: rng(), ball, rng });
        if (!volley) continue;
        needed.push(volley.entry.ball + 1);
        times.push(volley.entry.time);
        pockets[volley.entry.pocket]++;
      }
    }, 60_000);

    it("is stingy, but never hopeless", () => {
      const mean = needed.reduce((sum, count) => sum + count, 0) / needed.length;
      expect(mean).toBeGreaterThan(balls[0]);
      expect(mean).toBeLessThan(balls[1]);
      expect(quantile(times, 0.5)).toBeGreaterThan(median[0]);
      expect(quantile(times, 0.5)).toBeLessThan(median[1]);
      expect(quantile(times, 0.95)).toBeGreaterThan(late[0]);
      expect(quantile(times, 0.95)).toBeLessThan(late[1]);
      expect(Math.max(...times)).toBeLessThan(MAX_VOLLEY_BALLS * FIRE_INTERVAL + 10);
    });

    it("sometimes lets a lucky ball in right away", () => {
      expect(times.filter(time => time < 5).length / times.length).toBeGreaterThan(0.05);
      // 札を開き始める時刻（program.ts）より、ずっと後
      expect(Math.min(...times)).toBeGreaterThan(0.65);
    });

    it("rarely has to throw a volley away", () => {
      expect(runs - needed.length).toBeLessThanOrEqual(mostDiscards(runs));
    });

    it("gives every pocket a real share", () => {
      for (const count of pockets) {
        expect(count / needed.length).toBeGreaterThan(0.2);
        expect(count / needed.length).toBeLessThan(0.5);
      }
    });
  });
