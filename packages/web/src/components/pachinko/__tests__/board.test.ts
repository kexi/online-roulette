import { describe, expect, it } from "vitest";
import type { Point2 } from "../../../physics/ball";
import { createSeededRng } from "../../../physics/rng";
import {
  BALL_RADIUS,
  BUMPER,
  INNER_WALL,
  leanNails,
  MATERIALS,
  NAIL_BASE_Z,
  NAIL_RADIUS,
  NAILS,
  OUTER_WALL,
  POCKET,
  POCKETS,
  SHUTTER,
  shutterDepth,
  WINDMILL,
  WINDMILLS,
} from "../geometry";

/** 口のまわりの、すき間なく並べた釘の坂。ほかの釘は null */
const slopeOf = (index: number): string | null => {
  const { y, aim } = NAILS[index];
  if (!aim) return null;
  const height = y - POCKETS[aim.pocket].y;
  if (height > 0.0305 && height < 0.0365) return `${aim.pocket} roof`;
  const side = NAILS[index].x < POCKETS[aim.pocket].x ? "left" : "right";
  return `${aim.pocket} ${side} ${height < 0.02 ? "awning" : "wing"}`;
};

describe("nails", () => {
  it("leans every nail by at most about 15 degrees, without moving its foot", () => {
    const nails = leanNails(createSeededRng(1));
    expect(nails).toHaveLength(NAILS.length);
    nails.forEach(({ x, y, radius }, i) => {
      const angle = Math.atan2(Math.hypot(x - NAILS[i].x, y - NAILS[i].y), -NAIL_BASE_Z);
      expect(angle).toBeLessThan((15.5 * Math.PI) / 180);
      expect(radius).toBe(NAIL_RADIUS);
    });
    expect(leanNails(createSeededRng(1))).toEqual(nails);
    expect(leanNails(createSeededRng(2))).not.toEqual(nails);
  });

  it("never leaves a gap where a ball could get stuck", () => {
    const diameter = BALL_RADIUS * 2;
    const extremes = [
      [1, 1, 1],
      [-1, -1, -1],
      [1, -1, 1],
      [-1, 1, -1],
    ];
    const layouts = [
      ...extremes.map((bias, i) => leanNails(createSeededRng(i), bias)),
      ...Array.from({ length: 60 }, (_, i) => leanNails(createSeededRng(100 + i))),
    ];
    /** 屋根・命釘と庇・寄せ釘は、それぞれ球の落ちない間隔で並べた坂。同じ坂の釘どうしは次のテストで見る */
    const slopes = NAILS.map((_, i) => slopeOf(i));
    for (const nails of layouts) {
      const gap = { nail: Infinity, windmill: Infinity, wall: Infinity, lip: Infinity, bumper: Infinity };
      const measure = (kind: keyof typeof gap, a: Point2, b: Point2, radii: number) => {
        gap[kind] = Math.min(gap[kind], Math.hypot(a[0] - b[0], a[1] - b[1]) - radii);
      };
      nails.forEach(({ x, y, radius }, i) => {
        const at: Point2 = [x, y];
        for (let k = i + 1; k < nails.length; k++) {
          if (slopes[i] !== null && slopes[i] === slopes[k]) continue;
          measure("nail", at, [nails[k].x, nails[k].y], radius + nails[k].radius);
        }
        for (const w of WINDMILLS) measure("windmill", at, [w.x, w.y], radius + WINDMILL.radius);
        for (const point of [...OUTER_WALL, ...INNER_WALL]) measure("wall", at, point, radius);
        for (const p of POCKETS) {
          for (const side of [-1, 1]) {
            measure("lip", at, [p.x + side * POCKET.halfWidth, p.y], radius + POCKET.wallHalf);
          }
        }
        measure("bumper", at, [BUMPER.x, BUMPER.y], radius + BUMPER.radius);
      });
      expect(gap.nail).toBeGreaterThan(diameter + 0.0004);
      expect(gap.lip).toBeGreaterThan(diameter + 0.0004);
      expect(gap.windmill).toBeGreaterThan(diameter);
      expect(gap.wall).toBeGreaterThan(diameter);
      expect(gap.bumper).toBeGreaterThan(diameter);
    }
  });
});

describe("slopes around the pockets", () => {
  it("leave more than two balls of room between the roof and the wings, so that two balls cannot prop each other up", () => {
    for (const bias of [-1, 0, 1]) {
      for (let seed = 0; seed < 20; seed++) {
        const nails = leanNails(createSeededRng(seed), [bias, bias, bias]);
        const of = (name: string, pocket: number) =>
          nails.filter((_, i) => slopeOf(i)?.startsWith(`${pocket} `) && slopeOf(i)?.endsWith(name));
        POCKETS.forEach((_, pocket) => {
          for (const roof of of("roof", pocket)) {
            for (const wing of of("wing", pocket)) {
              const gap = Math.hypot(roof.x - wing.x, roof.y - wing.y) - NAIL_RADIUS * 2;
              expect(gap).toBeGreaterThan(BALL_RADIUS * 4);
            }
          }
        });
      }
    }
  });

  it("are the same for every pocket", () => {
    const around = POCKETS.map((p, pocket) =>
      NAILS.flatMap(({ x, y, aim }) =>
        aim?.pocket === pocket ? [[x - p.x, y - p.y, aim.shift].map(value => Math.round(value * 1e7) || 0)] : []
      )
    );
    expect(around[0].length).toBeGreaterThan(10);
    expect(around[1]).toEqual(around[0]);
    expect(around[2]).toEqual(around[0]);
  });

  it("are too tight for a ball to fall through and too steep for one to rest on", () => {
    const contact = BALL_RADIUS + NAIL_RADIUS;
    for (let seed = 0; seed < 60; seed++) {
      const nails = leanNails(createSeededRng(seed), [1, -1, 0]);
      const chains = new Map<string, Point2[]>();
      nails.forEach(({ x, y }, i) => {
        const slope = slopeOf(i);
        if (slope === null) return;
        // 屋根の頂点は左右両方の坂に入る
        for (const side of slope.endsWith("roof") && Math.abs(NAILS[i].x - POCKETS[Number(slope[0])].x) < 1e-6
          ? ["left", "right"]
          : [x < POCKETS[Number(slope[0])].x ? "left" : "right"]) {
          const key = `${slope} ${side}`;
          chains.set(key, [...(chains.get(key) ?? []), [x, y]]);
        }
      });
      expect(chains.size).toBe(POCKETS.length * 6);
      for (const chain of chains.values()) {
        chain.sort((a, b) => a[1] - b[1]);
        for (let i = 1; i < chain.length; i++) {
          const dx = Math.abs(chain[i][0] - chain[i - 1][0]);
          const dy = chain[i][1] - chain[i - 1][1];
          const distance = Math.hypot(dx, dy);
          // 釘どうしは重ならず、すき間は球よりはっきり狭い
          expect(distance - NAIL_RADIUS * 2).toBeGreaterThan(0.0008);
          expect(distance - NAIL_RADIUS * 2).toBeLessThan(BALL_RADIUS);
          // 2 本の間のくぼみより坂のほうが、摩擦のぶんを足しても急
          const dip = Math.asin(distance / 2 / contact);
          expect(Math.atan2(dy, dx) - dip).toBeGreaterThan(Math.atan(MATERIALS.steel.nail.friction));
        }
      }
    }
  });
});

describe("shutters", () => {
  it("rise from inside the cup to the rim", () => {
    for (const entered of [true, false]) {
      expect(shutterDepth(0, entered)).toBeGreaterThan(0);
      expect(shutterDepth(SHUTTER.seconds, entered)).toBe(0);
      expect(shutterDepth(9, entered)).toBe(0);
    }
  });
});
