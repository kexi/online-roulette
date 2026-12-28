import { cryptoRandom } from "@tainakanchu/roulette-core";
import { simulateVolley } from "./board";
import { leanNails } from "./geometry";
import type { PhysicsReply, PhysicsRequest } from "./physicsRunner";
import { type PachinkoPhysics, simulatePhysics } from "./simulate";

// 1 ゲームの球の動きを、描画を止めずに計算する。選択肢も席順も、ここには届かない。

/** 軌跡の実体。写さずに持ち主ごと渡す */
const buffersOf = ({ volley, chutes, dishes }: PachinkoPhysics): Transferable[] =>
  [...volley.windmills, ...[...volley.balls, ...chutes, ...dishes].map(({ trajectory }) => trajectory.samples)].map(
    ({ buffer }) => buffer as ArrayBuffer
  );

const reply = (message: PhysicsReply, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

self.onmessage = ({ data }: MessageEvent<PhysicsRequest>) => {
  try {
    const physics = simulatePhysics({ ...data, rng: cryptoRandom });
    reply({ physics }, buffersOf(physics));
  } catch (error) {
    reply({ error: String(error) });
  }
};

// 読み込んだ直後に 1 回から打ちして捨て、台の探索表とコードを温めておく。最初の打ち出しだけ待たせないため
simulateVolley({ nails: leanNails(Math.random), power: 0.5, ball: "steel", rng: Math.random });
