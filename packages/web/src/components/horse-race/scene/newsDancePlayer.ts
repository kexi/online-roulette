import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { DanceDirector } from "./newsDance";
import { loadChoreography } from "./newsEnding";
import { NewsStudio, createNewsScreens, loadNewsModels } from "./newsStudio";

const element = (id: string) => document.getElementById(id) as HTMLInputElement;
const message = document.querySelector("p")!;
const canvas = document.querySelector("canvas")!;
const params = new URLSearchParams(location.search);
const capture = params.has("capture");
const ending = params.has("ending");
document.documentElement.classList.toggle("capture", capture);
document.documentElement.classList.toggle("ending", ending);
async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: capture });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  const [models, score] = await Promise.all([loadNewsModels(), loadChoreography()]);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const lighting = pmrem.fromScene(room, 0.04);
  pmrem.dispose();
  room.dispose();
  const studio = new NewsStudio(renderer, models, createNewsScreens(models), lighting.texture);
  studio.setOnAir(true);
  studio.setInfo({
    photo: null,
    race: "スタジオダンス",
    winner: "",
    course: "",
    time: "",
    resultTitle: "NEWS R",
    corner: ending ? "競馬" : "DANCE",
    rows: [],
    cueCard: () => ({ lines: [], accent: [] }),
  });
  const segment = studio.setSegment(
    {
      id: ending ? "closing" : "headline",
      seconds: ending ? 5 : score.tracks.length / score.fps,
      shot: ending ? "closing" : "twoShot",
      speaker: ending ? "sub" : null,
      telop: null,
      script: null,
      wall: "logo",
    },
    0,
    ending ? score : undefined
  );
  const director = ending ? null : new DanceDirector(studio, score);
  const rigs = studio.performers.map(actor => {
    const helper = new THREE.SkeletonHelper(actor!.group);
    const material = helper.material as THREE.LineBasicMaterial;
    material.depthTest = false;
    material.vertexColors = false;
    material.color.set("#55fff0");
    material.toneMapped = false;
    helper.renderOrder = 80;
    studio.scene.add(helper);
    return helper;
  });
  const timeline = element("timeline");
  const frames = Math.round(segment.seconds * score.fps);
  element("duration").textContent = segment.seconds.toFixed(2) + " s";
  if (ending) {
    element("title").textContent = "ニュースの締めとダンス";
    const link = document.querySelector<HTMLAnchorElement>("#switch")!;
    link.textContent = "ダンスのみ";
    link.href = location.pathname;
  }
  timeline.max = String(frames - 1);
  let frame = THREE.MathUtils.clamp(Number(params.get("frame")) || 0, 0, frames - 1);
  let wide = params.has("wide");
  let bones = params.has("bones");
  let playing = !params.has("pause");
  let pending = 0;
  let previous = 0;
  function draw(dt = 0, interval = 0) {
    studio.frameInterval(document.hidden ? 0 : interval);
    for (const rig of rigs) rig.visible = bones;
    if (director) {
      director.draw(frame, dt, wide);
    } else {
      studio.wideDance = wide;
      studio.update(frame / score.fps);
      studio.render();
    }
    timeline.value = String(Math.floor(frame));
    element("now").textContent = (frame / score.fps).toFixed(2);
    element("frame").textContent = String(Math.floor(frame)).padStart(3, "0") + " F";
    element("play").textContent = playing ? "一時停止" : "再生";
    element("wide").setAttribute("aria-pressed", String(wide));
    element("bones").setAttribute("aria-pressed", String(bones));
  }
  function tick(now: number) {
    const interval = previous ? (now - previous) * 0.001 : 0;
    const seconds = interval * Number(element("speed").value);
    previous = now;
    frame = (frame + score.fps * seconds) % frames;
    draw(seconds, interval);
    if (playing) pending = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    previous = 0;
    cancelAnimationFrame(pending);
  }
  function seek(to: number) {
    pause();
    frame = THREE.MathUtils.clamp(Math.round(to), 0, frames - 1);
    draw();
  }
  function toggle() {
    if (playing) {
      pause();
      draw();
      return;
    }
    playing = true;
    pending = requestAnimationFrame(tick);
  }
  element("play").onclick = toggle;
  element("prev").onclick = () => seek(Math.floor(frame) - 1);
  element("next").onclick = () => seek(Math.floor(frame) + 1);
  element("wide").onclick = () => {
    wide = !wide;
    draw();
  };
  element("bones").onclick = () => {
    bones = !bones;
    draw();
  };
  timeline.oninput = () => seek(Number(timeline.value));
  canvas.onclick = toggle;
  window.onkeydown = event => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLButtonElement
    )
      return;
    if (event.key === " ") {
      event.preventDefault();
      toggle();
    }
    if (event.key === "ArrowRight") seek(Math.floor(frame) + 1);
    if (event.key === "ArrowLeft") seek(Math.floor(frame) - 1);
  };
  function resize() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    renderer.setSize(width, height, false);
    studio.setSize(width, height);
    draw();
  }
  window.addEventListener("resize", resize);
  resize();
  message.hidden = true;
  document.body.dataset.ready = "true";
  if (playing) pending = requestAnimationFrame(tick);
}
void start().catch(error => {
  message.textContent = "読み込みに失敗しました。ページを再読み込みしてください。";
  console.error(error);
});
