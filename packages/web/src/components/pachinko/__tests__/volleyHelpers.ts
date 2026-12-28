import { beforeAll, describe, expect, it } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { boardImpacts, type BoardVolley, FIRE_INTERVAL, MAX_VOLLEY_BALLS, SAMPLE_DT, simulateVolley } from "../board";
import { BALL_RADIUS, FIELD_RADIUS, leanNails, POCKET, POCKETS, RAIL_RADIUS, SHUTTER, WINDMILLS } from "../geometry";

/** 並列に走らせるため、同じ検証を種を変えて 2 つのファイルに分けている */
export const describeVolleys = (seed: number, attempts: number) =>
  describe(`volley (seed ${seed})`, () => {
    const volleys: BoardVolley[] = [];

    // 遊ぶたびに釘と強さが変わるものとして、まとめて打っておく
    beforeAll(() => {
      const rng = createSeededRng(seed);
      for (let i = 0; i < attempts; i++) {
        const volley = simulateVolley({ nails: leanNails(rng), power: rng(), ball: "steel", rng });
        if (volley) volleys.push(volley);
      }
    }, 60_000);

    it("fires at a steady pace until exactly one ball enters a pocket", () => {
      for (const { balls, entry, shutterTime, duration } of volleys) {
        expect(balls.length).toBeLessThanOrEqual(MAX_VOLLEY_BALLS);
        balls.forEach((ball, i) => {
          expect(ball.fireTime).toBeCloseTo(i * FIRE_INTERVAL, 9);
          expect(ball.fireTime).toBeLessThan(entry.time);
          expect(ball.entered).toBe(i === entry.ball);
          expect(ball.trajectory.duration).toBeCloseTo(ball.exitTime - ball.fireTime, 6);
          // 弱く打ってもレールを越える
          expect(ball.gateTime).not.toBeNull();
        });
        expect(balls.length).toBe(Math.floor((entry.time - SAMPLE_DT) / FIRE_INTERVAL + 1e-6) + 1);
        expect(balls[entry.ball].exitTime).toBe(entry.time);
        expect(shutterTime).toBe(entry.time);
        expect(Math.max(...balls.map(ball => ball.exitTime))).toBeCloseTo(duration, 9);
      }
    });

    it("swallows the first ball that reaches a pocket and keeps every later one out", () => {
      // 数百万サンプルあるので、expect は外れたときだけ呼ぶ
      for (const { balls, entry } of volleys) {
        balls.forEach(({ trajectory, fireTime }, i) => {
          for (let k = 0; k < trajectory.sampleCount; k++) {
            const x = trajectory.samples[k * 8];
            const y = trajectory.samples[k * 8 + 1];
            const time = fireTime + k * trajectory.sampleDt;
            const inside = POCKETS.findIndex(
              p => Math.abs(x - p.x) < POCKET.halfWidth && y < p.y - POCKET.entryDepth && y > p.y - POCKET.depth
            );
            const expected = i === entry.ball && k === trajectory.sampleCount - 1 ? entry.pocket : -1;
            if (inside !== expected) expect(inside).toBe(expected);
            // ふたが閉じきった後は、口の縁より下に沈まない
            if (time > entry.time + SHUTTER.seconds + 0.05) {
              const closed = POCKETS.some(p => Math.abs(x - p.x) < 0.006 && y < p.y + 0.004 && y > p.y - POCKET.depth);
              if (closed) expect.fail("went through a closed shutter");
            }
          }
        });
      }
    });

    it("keeps the balls on the board and apart from each other", () => {
      for (const { balls } of volleys.slice(0, 60)) {
        balls.forEach((ball, i) => {
          const { samples, sampleCount } = ball.trajectory;
          for (let k = 0; k < sampleCount; k++) {
            const [x, y] = [samples[k * 8], samples[k * 8 + 1]];
            if (y > -0.09 && Math.hypot(x, y) >= FIELD_RADIUS - BALL_RADIUS + 1e-3) expect.fail("left the board");
            // いったん盤面に出たら、打ち出しレールには戻らない
            const out = ball.gateTime !== null && ball.fireTime + k * SAMPLE_DT > ball.gateTime + 0.1;
            if (out && y > -0.09 && x < -0.13 && Math.hypot(x, y) >= RAIL_RADIUS)
              expect.fail("fell back into the rail");
          }
          const next = balls[i + 1];
          if (!next) return;
          const lag = Math.round((next.fireTime - ball.fireTime) / SAMPLE_DT);
          for (let k = lag; k < sampleCount && k - lag < next.trajectory.sampleCount; k++) {
            const o = (k - lag) * 8;
            const distance = Math.hypot(
              samples[k * 8] - next.trajectory.samples[o],
              samples[k * 8 + 1] - next.trajectory.samples[o + 1]
            );
            if (distance <= BALL_RADIUS * 2 - 3e-4) expect.fail("balls overlap");
          }
        });
      }
    });

    it("records the windmills on the clock of the board", () => {
      for (const { windmills, duration, sampleDt } of volleys) {
        expect(windmills).toHaveLength(WINDMILLS.length);
        for (const channel of windmills) expect((channel.length - 1) * sampleDt).toBeCloseTo(duration, 6);
      }
    });

    it("lists the impacts of all balls in order, including balls that hit each other", () => {
      const impacts = volleys.map(boardImpacts);
      for (const list of impacts) expect(list.every((e, i) => e.time >= (list[i - 1]?.time ?? 0))).toBe(true);
      expect(impacts.flat().filter(e => e.surface === "ball").length).toBeGreaterThan(20);
      expect(impacts.flat().filter(e => e.surface === "windmill").length).toBeGreaterThan(20);
    });
  });
