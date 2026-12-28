import { cryptoRandom } from "@tainakanchu/roulette-core";
import { type PachinkoPhysics, type PhysicsInput, simulatePhysics } from "./simulate";

// 1 ゲームの計算を Worker に頼む。入るまでに 2 分打ち続けることもあり、同じ処理の中で計算すると画面が固まる。
//
// 見せ始めるのは、最後まで計算できてから。捨てた打ち出しが画面に出ることはない。
// 計算は見せる長さの 1/300 ほどで済む（6 倍遅い端末でも 1/50）ので、計算しながら見せる仕組みは持たない。

export type PhysicsRequest = Omit<PhysicsInput, "rng">;
export type PhysicsReply = { physics: PachinkoPhysics } | { error: string };

export interface PhysicsHandlers {
  onDone(physics: PachinkoPhysics): void;
  /** 計算が決着しなかった */
  onFail(error: unknown): void;
}

/** これだけ待っても答えがなければ、Worker をあきらめる（ミリ秒）。遅い端末のいちばん長いゲームより長くする */
const PATIENCE = 12_000;

export class PhysicsRunner {
  private worker: Worker | null = null;
  /** Worker を使えないとわかった。以後はその場で計算する */
  private unavailable = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private job: { request: PhysicsRequest; handlers: PhysicsHandlers } | null = null;

  /** 作った時点で Worker のコードを読み込み始め、最初の打ち出しで待たせない */
  constructor() {
    this.start();
  }

  /** 前の計算が残っていれば取り消す。handlers は、必ずこの関数から戻った後に呼ぶ */
  run(request: PhysicsRequest, handlers: PhysicsHandlers): void {
    this.cancel();
    this.start();
    this.job = { request, handlers };
    if (this.worker) {
      this.worker.postMessage(request);
      this.timer = setTimeout(() => this.giveUp(), PATIENCE);
    } else {
      this.computeHere();
    }
  }

  /** 途中の計算を止める。この後、前の handlers は呼ばれない */
  cancel(): void {
    clearTimeout(this.timer);
    if (!this.job) return;
    this.job = null;
    // 計算中の Worker は止まるまで次の頼みを聞けないので、作り直す
    this.stop();
    this.start();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.job = null;
    this.unavailable = true;
    this.stop();
  }

  private start(): void {
    if (this.worker || this.unavailable) return;
    try {
      this.worker = new Worker(new URL("./physics.worker.ts", import.meta.url), { type: "module" });
    } catch {
      this.unavailable = true;
      return;
    }
    this.worker.onmessage = ({ data }: MessageEvent<PhysicsReply>) => this.settle(data);
    this.worker.onerror = this.worker.onmessageerror = () => this.giveUp();
  }

  private stop(): void {
    if (!this.worker) return;
    this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
    this.worker.terminate();
    this.worker = null;
  }

  private settle(reply: PhysicsReply): void {
    const { job } = this;
    if (!job) return;
    clearTimeout(this.timer);
    this.job = null;
    if ("physics" in reply) job.handlers.onDone(reply.physics);
    else job.handlers.onFail(new Error(reply.error));
  }

  private giveUp(): void {
    this.unavailable = true;
    this.stop();
    if (this.job) this.computeHere();
  }

  /** Worker を使えないときの代わり。押した瞬間の表示を先に描かせてから計算する */
  private computeHere(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.job) return;
      let reply: PhysicsReply;
      try {
        reply = { physics: simulatePhysics({ ...this.job.request, rng: cryptoRandom }) };
      } catch (error) {
        reply = { error: String(error) };
      }
      this.settle(reply);
    }, 40);
  }
}
