import { afterEach, expect, it, vi } from "vitest";
import { loadNewsModels } from "../newsStudio";
import { RaceScene } from "../RaceScene";

vi.mock("../newsEnding", () => ({ planNewsEnding: () => () => undefined }));
vi.mock("../newsStudio", () => ({ NewsStudio: vi.fn(), StudioRoom: vi.fn(), loadNewsModels: vi.fn() }));

it("スタジオのコードが届く前に画面を閉じたら、モデルも 3D テクスチャも頼まない", async () => {
  const scene = Object.assign(Object.create(RaceScene.prototype), { disposed: false, studioLoading: null });
  const loading = scene.prepareNews();
  scene.disposed = true;
  expect(await loading).toBeNull();
  expect(loadNewsModels).not.toHaveBeenCalled();
});

// レース本体とWebGLは構築せず、暗転から最初のカットを渡すまでを実際の順で通す。
function controlRoom() {
  vi.useFakeTimers();
  const studio = { setInfo: vi.fn(), setOnAir: vi.fn() };
  let deliver!: (room: typeof studio | null) => void;
  const loading = new Promise<typeof studio | null>(done => (deliver = done));
  const scene = Object.assign(Object.create(RaceScene.prototype), {
    newsroom: { finish: vi.fn() },
    loadNews: vi.fn(() => loading),
    enterNewsSegment: vi.fn(),
    stopReplay: vi.fn(),
    disposed: false,
  });
  const onEnd = vi.fn();
  const start = () => scene.startNews([{ id: "headline" }], {}, { onEnd });
  return { scene, onEnd, studio, deliver, start };
}

afterEach(() => vi.useRealTimers());

it("スタジオが届かなければ数秒で競馬場へ戻り、遅着分は次の出走でだけ使う", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(onEnd).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scene.news).toBeNull();
  expect(scene.stopReplay).toHaveBeenCalledOnce();
  expect(onEnd).toHaveBeenCalledOnce();
  deliver(studio);
  await vi.advanceTimersByTimeAsync(0);
  expect(scene.enterNewsSegment).not.toHaveBeenCalled();
  start();
  await vi.advanceTimersByTimeAsync(5000);
  expect(scene.loadNews).toHaveBeenCalledOnce();
  expect(studio.setInfo).toHaveBeenCalledOnce();
  expect(scene.enterNewsSegment).toHaveBeenCalledExactlyOnceWith(0);
  expect(onEnd).toHaveBeenCalledOnce();
});

it("手動スキップや放送の差し替えが古いタイマーで新しいカットを終了させない", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  await vi.advanceTimersByTimeAsync(1200);
  start();
  await vi.advanceTimersByTimeAsync(2500);
  expect(onEnd).not.toHaveBeenCalled();
  scene.stopNews();
  deliver(studio);
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).not.toHaveBeenCalled();
  expect(studio.setInfo).not.toHaveBeenCalled();
  expect(scene.enterNewsSegment).not.toHaveBeenCalled();
});

it("取得失敗では待機を打ち切り終了通知は一回だけ", async () => {
  const { scene, onEnd, deliver, start } = controlRoom();
  start();
  deliver(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(scene.news).toBeNull();
  expect(onEnd).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).toHaveBeenCalledOnce();
});

it("画面を閉じた後の到着やタイムアウトで画面を操作しない", async () => {
  const { scene, onEnd, studio, deliver, start } = controlRoom();
  start();
  scene.disposed = true;
  deliver(studio);
  await vi.advanceTimersByTimeAsync(5000);
  expect(onEnd).not.toHaveBeenCalled();
  expect(studio.setInfo).not.toHaveBeenCalled();
});
