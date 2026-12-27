import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeededRng } from "../../../physics/rng";
import { leanNails } from "../geometry";
import { createTable } from "../layout";
import { type PhysicsReply, type PhysicsRequest, PhysicsRunner } from "../physicsRunner";
import type { PachinkoPhysics } from "../simulate";

// 計算を頼む・取り消す・代わりに自分で計算する、の道筋。計算の中身は simulate.test.ts で見る。

const request: PhysicsRequest = {
  table: createTable(6),
  nails: leanNails(createSeededRng(1)),
  power: 0.5,
  quick: true,
  ball: "steel",
};

/** 頼まれたことを覚えるだけで、返事は試験の側からする */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: PhysicsReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  readonly postMessage = vi.fn<(message: PhysicsRequest) => void>();
  readonly terminate = vi.fn();
  constructor() {
    FakeWorker.all.push(this);
  }
}
const last = () => FakeWorker.all[FakeWorker.all.length - 1];
const handlers = () => ({ onDone: vi.fn<(physics: PachinkoPhysics) => void>(), onFail: vi.fn() });
const physics = { leaf: 3 } as PachinkoPhysics;

beforeEach(() => {
  FakeWorker.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PhysicsRunner", () => {
  it("asks the worker without blocking, and hands the answer over once", () => {
    const runner = new PhysicsRunner();
    const { onDone, onFail } = handlers();
    runner.run(request, { onDone, onFail });
    expect(FakeWorker.all).toHaveLength(1);
    expect(last().postMessage).toHaveBeenCalledWith(request);
    // 選択肢も席順も渡していない
    expect(Object.keys(request).sort()).toEqual(["ball", "nails", "power", "quick", "table"]);
    expect(onDone).not.toHaveBeenCalled();
    last().onmessage?.({ data: { physics } });
    expect(onDone).toHaveBeenCalledExactlyOnceWith(physics);
    vi.runAllTimers();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onFail).not.toHaveBeenCalled();
    expect(last().terminate).not.toHaveBeenCalled();
  });

  it("stops a calculation that is no longer wanted", () => {
    const runner = new PhysicsRunner();
    const [first, second] = [handlers(), handlers()];
    runner.run(request, first);
    const old = last();
    const answer = old.onmessage;
    runner.cancel();
    expect(old.terminate).toHaveBeenCalled();
    // 止める直前に出ていた答えが遅れて届いても使わない
    answer?.({ data: { physics } });
    runner.run(request, second);
    expect(last()).not.toBe(old);
    last().onmessage?.({ data: { physics } });
    expect(first.onDone).not.toHaveBeenCalled();
    expect(second.onDone).toHaveBeenCalledTimes(1);
  });

  it("does nothing after it is disposed", () => {
    const runner = new PhysicsRunner();
    const { onDone, onFail } = handlers();
    runner.run(request, { onDone, onFail });
    runner.dispose();
    vi.runAllTimers();
    expect(last().terminate).toHaveBeenCalled();
    expect(FakeWorker.all).toHaveLength(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(onFail).not.toHaveBeenCalled();
  });

  it("reports a game that did not settle", () => {
    const { onDone, onFail } = handlers();
    new PhysicsRunner().run(request, { onDone, onFail });
    last().onmessage?.({ data: { error: "did not settle" } });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it.each([
    ["cannot be created", () => vi.stubGlobal("Worker", undefined), () => {}],
    ["fails to load", () => {}, () => last().onerror?.()],
    ["never answers", () => {}, () => vi.advanceTimersByTime(12_000)],
  ])("calculates by itself when the worker %s", (_, before, after) => {
    before();
    const { onDone, onFail } = handlers();
    new PhysicsRunner().run(request, { onDone, onFail });
    after();
    vi.runAllTimers();
    expect(onFail).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0].volley.balls.filter(ball => ball.entered)).toHaveLength(1);
  });

  it("can be cancelled while it is about to calculate by itself", () => {
    vi.stubGlobal("Worker", undefined);
    const runner = new PhysicsRunner();
    const { onDone } = handlers();
    runner.run(request, { onDone, onFail: vi.fn() });
    runner.cancel();
    vi.runAllTimers();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("physics.worker", () => {
  it("answers with a whole game and gives its buffers away", async () => {
    const scope: {
      onmessage?: (event: { data: PhysicsRequest }) => void;
      postMessage: (message: PhysicsReply, options: { transfer: Transferable[] }) => void;
    } = { postMessage: vi.fn() };
    vi.stubGlobal("self", scope);
    await import("../physics.worker");
    let reply: PhysicsReply | null = null;
    let sent: PhysicsReply | null = null;
    scope.postMessage = (message, options) => {
      sent = message;
      reply = structuredClone(message, options);
    };
    scope.onmessage?.({ data: structuredClone(request) });
    const got = reply as PhysicsReply | null;
    const original = sent as PhysicsReply | null;
    if (!got || !("physics" in got) || !original || !("physics" in original)) return expect.fail("no answer");
    const { volley, dishes, chutes, position } = got.physics;
    expect(volley.balls[volley.entry.ball].entered).toBe(true);
    expect(dishes).toHaveLength(chutes.length);
    expect(position).toBeLessThan(6);
    // 写しを作らずに渡したので、元の側は空になっている
    for (const { trajectory } of [...original.physics.volley.balls, ...original.physics.dishes]) {
      expect(trajectory.samples).toHaveLength(0);
    }
  });
});
