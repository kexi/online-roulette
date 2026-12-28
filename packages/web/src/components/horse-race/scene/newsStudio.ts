import { danceDepth, DanceDirector, type Choreography } from "./newsDance";
import { walkOn, walkOnSeconds, lastPoseSeconds } from "./newsWalkOn";
import { neutral, sampleAction, type NewsAction, type NewsPose } from "./newsActions";
import * as THREE from "three";
import { studioAir, type NewsWind } from "./newsWind";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { NewsLens } from "./newsLens";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { StudioBounce, shoeContacts } from "./newsLighting";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { NewsSegment, NewsShot } from "../../../utils/raceNews";
import { loadModel, takeNode, type ModelPart } from "./models";
import { NewsAnchor, type AnchorRole } from "./newsAnchors";
import { personMaterial } from "./newsPeopleMaterials";
import type { Person } from "./newsHead";
import { NewsCrew } from "./newsCrew";
import { addDetail, addFloorReflection, PlanarReflection } from "./newsMaterials";
import { createFloorMonitorScreen, createProgramLogo, createSideScreenBackground } from "./newsGraphicsTextures";
import { NewsScreens, type NewsWallInfo } from "./newsScreens";
import { ShaderWarmup } from "./shaderWarmup";
import { NEWS_VOLUMES, orderVolumes } from "./volumeStore";
import { createVolumeTexture } from "./volumeTexture";

// レースの後に流すニュース番組のスタジオ。競馬場とは別のシーン（単位はメートル）で、同じレンダラーで描く。
// セットと人物・衣装・機材を組み合わせ、材質・照明・カメラワーク・画面の中身はここで付ける。

interface PortraitImages {
  skin: HTMLImageElement;
  views: HTMLImageElement;
}

export interface NewsModels {
  studio: GLTF;
  anchors: GLTF;
  wardrobe: GLTF;
  equipment: GLTF;
  crew: { model: GLTF; images: PortraitImages } | null;
  portraits: HTMLImageElement;
  wool: HTMLImageElement[];
  wall: HTMLImageElement;
  skyline: HTMLImageElement;
  main: PortraitImages;
  sub: PortraitImages;
}

const loadPlate = (name: string) => {
  // NetworkFirst がタイムアウトした場合も、動画への切り替え前の顔を再利用しない。
  const revision = name === "sub-skin" ? "?v=video" : "";
  return new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}models/news/${name}.webp${revision}`);
};

const plateTexture = (image: HTMLImageElement) => {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
};

/** スタジオのモデルを読み込む（レースが始まったら先に読み始めておく）。AD は読めなくてもニュースは流す */
const loadPortrait = async (name: string): Promise<PortraitImages> => {
  const [skin, views] = await Promise.all([loadPlate(`${name}-skin`), loadPlate(`${name}-views`)]);
  return { skin, views };
};

export const loadNewsModels = async (): Promise<NewsModels> => {
  orderVolumes(NEWS_VOLUMES);
  const [studio, anchors, wardrobe, equipment, crew, portraits, wall, skyline, main, sub, wool] = await Promise.all([
    loadModel("news-studio.glb"),
    loadModel("news-anchors.glb"),
    loadModel("news-wardrobe.glb"),
    loadModel("news-equipment.glb"),
    Promise.all([loadModel("news-ad.glb"), loadPortrait("ad")])
      .then(([model, images]) => ({ model, images }))
      .catch(error => {
        console.warn("Failed to load news crew", error);
        return null;
      }),
    loadPlate("presenters"),
    loadPlate("editorial-wall"),
    loadPlate("skyline"),
    loadPortrait("main"),
    loadPortrait("sub"),
    Promise.all(
      ["wool-diff", "wool-nor_gl", "wool-rough", "jacquard"].map(name =>
        new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}models/news/${name}.jpg`)
      )
    ),
  ]);
  return { studio, anchors, wardrobe, equipment, crew, portraits, wall, skyline, main, sub, wool };
};

/** スタジオの画面。絵を描くのに時間がかかるので、セットとは別に、先に作れるようにする */
export const createNewsScreens = ({ wall }: NewsModels) =>
  new NewsScreens({
    wall,
    logo: createProgramLogo().image as CanvasImageSource,
    side: createSideScreenBackground().image as CanvasImageSource,
    floor: createFloorMonitorScreen().image as CanvasImageSource,
  });

/** 磨いた天板・艶のある床・ガラスに映る、スタジオらしい明るい部屋。一度だけ描いて環境光にする */
export class StudioRoom {
  private readonly set = new RoomEnvironment();
  private readonly shaders: ShaderWarmup;
  private light: THREE.WebGLRenderTarget | null = null;

  /** @param target 画面でない描画先ならどれでもよい。シェーダーは、画面に描くときと違うものになる */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    target: THREE.WebGLRenderTarget
  ) {
    this.shaders = new ShaderWarmup(renderer, this.set, new THREE.PerspectiveCamera(), target);
    this.shaders.ask(this.set);
  }

  /** 描けるか。シェーダーができる前に描くと、できるまで中継が止まる */
  get isReady() {
    return this.shaders.isLinked;
  }

  draw() {
    if (!this.light) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.light = pmrem.fromScene(this.set, 0.04);
      pmrem.dispose();
    }
    return this.light.texture;
  }

  dispose() {
    this.shaders.dispose();
    this.set.dispose();
    this.light?.dispose();
  }
}

/** ステージ（円形の床）の上面の高さ */
const STAGE_TOP = 0.08;
const WALL_ASPECT = 16 / 9;
/** キャスターの席（main は画面の左、sub は右） */
const SEAT_X: Record<AnchorRole, number> = { main: -0.85, sub: 0.85 };

// 袖口・手の接触影は天板の上の原稿にも同じ強さで落とす。
const DESK_CONTACT = /* glsl */ `
  uniform vec3 uHands[12];
  float deskLight(vec2 position) {
    float occlusion = 0.;
    for(int i=0;i<12;i+=3){
      for(int j=0;j<2;j++){
        vec3 a=uHands[i+j], b=uHands[i+j+1];
        vec2 ab=b.xz-a.xz;
        float t=clamp(dot(position-a.xz,ab)/max(.00001,dot(ab,ab)),0.,1.);
        vec3 contact=mix(a,b,t);
        float h=max(0.,contact.y-.854);
        vec2 d=position-contact.xz;
        float r=(j==0?.056:.041)+h*.47;
        occlusion+=.88*exp(-dot(d,d)/(r*r)-h*21.);
      }
    }
    return max(.072,exp(-occlusion*1.55));
  }
`;
/**
 * AD の立ち位置。左と正面のスタジオカメラ（x = -1.6, 0）の間で、キャスターの方を向く。
 * 正面の放送カメラと、その引きの画角から外れた位置でカンペを出す。
 */
const CREW_POSITION = new THREE.Vector3(-0.75, 0, 4.3);

interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** 縦の画角（度） */
  fov: number;
}

const pose = (position: [number, number, number], target: [number, number, number], fov: number): CameraPose => ({
  position: new THREE.Vector3(...position),
  target: new THREE.Vector3(...target),
  fov,
});

const lerpPose = (a: CameraPose, b: CameraPose, t: number, out: CameraPose) => {
  out.position.lerpVectors(a.position, b.position, t);
  out.target.lerpVectors(a.target, b.target, t);
  out.fov = THREE.MathUtils.lerp(a.fov, b.fov, t);
  return out;
};

const easeInOut = (t: number) => {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/**
 * カットごとのカメラ。スタジオカメラ（ペデスタル）の前から望遠で撮る。カットの間はゆっくり寄る・引く。
 * [始まり, 終わり, 動きにかける秒数]
 */
const SHOTS: Record<Exclude<NewsShot, "vtr">, [CameraPose, CameraPose, number]> = {
  // 番組の頭: クレーンで高い所から降りてくる
  opening: [pose([0.14, 1.93, 4.72], [0, 1.36, -1.1], 40), pose([0, 1.57, 4.32], [0, 1.27, -0.92], 36), 3],
  // メインキャスターを画面の左 1/3 に置き、右の空いた所に肩のパネル（HTML）を出す
  mainSingle: [
    pose([-0.92, 1.38, 3.95], [-0.635, 1.145, -0.5], 10.6),
    pose([-0.92, 1.38, 3.8], [-0.635, 1.145, -0.5], 10.1),
    6,
  ],
  subSingle: [
    pose([1.08, 1.3, 3.95], [0.64, 1.1, -0.55], 10.3),
    pose([1.06, 1.29, 3.75], [0.64, 1.107, -0.55], 9.9),
    6,
  ],
  // 2 人の頭が画面の上 1/3 に来るよう、少し上から
  twoShot: [pose([0, 1.5, 4.5], [0, 1.18, -0.6], 24), pose([0, 1.48, 4.2], [0, 1.18, -0.6], 23), 5],
  sideTwoShot: [pose([3.0, 1.6, 3.6], [-0.2, 1.2, -1], 30), pose([2.8, 1.55, 3.4], [-0.2, 1.2, -1], 29), 5],
  // 背後の大型ビジョンを正面から（下の縁に 2 人の頭が少し入る）
  wall: [pose([0, 2.1, 2.7], [0, 2.1, -3.2], 33), pose([0, 2.12, 2.3], [0, 2.12, -3.2], 31), 6],
  // 切り替えの手違い: メインキャスターの左後ろから、スタジオカメラとカンペを掲げる AD を撮ってしまう（慌ててズームする）
  blooper: [
    pose([-1.77, 1.66, -1.25], [-0.72, 1.38, 4.05], 12.6),
    pose([-1.72, 1.65, -1.2], [-0.75, 1.408, 4.05], 7.65),
    1.6,
  ],
  // 番組の終わり: ツーショットから引いて、スタジオ全体へ
  closing: [pose([0, 1.48, 4.2], [0, 1.18, -0.6], 23), pose([0, 1.71, 4.72], [0, 1.31, -0.93], 37), 5],
};

/** 画面ごとのノード名 */
const SCREEN_NODES = new Set([
  "VideoWallScreen",
  "SideScreenL",
  "SideScreenR",
  "FloorMonitorL",
  "FloorMonitorR",
  "TabletScreen",
]);

export class NewsStudio {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 60);
  private readonly composer: EffectComposer;
  private readonly graphics = new THREE.Scene();
  private readonly graphicsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  private readonly resultPanel: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly lens = new NewsLens();
  private readonly bloom: UnrealBloomPass;
  private readonly bounce = new StudioBounce();
  private readonly feet: ReturnType<typeof shoeContacts>[] = [];
  private readonly keys: THREE.SpotLight[] = [];
  private depth = -0.55;
  private readonly reflection = new PlanarReflection(STAGE_TOP);
  private readonly anchors: Record<AnchorRole, NewsAnchor>;
  private readonly crew: NewsCrew | null;
  private info: NewsWallInfo | null = null;
  /** カットの始まりの時点の、番組の残り時間（秒） */
  private remainingAtStart = 0;
  private readonly floors: THREE.Object3D[] = [];
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly pose = pose([0, 0, 0], [0, 0, 0], 30);
  private segment: NewsSegment | null = null;
  private segmentTime = 0;
  private ending?: { score: Choreography; start: number };
  private director?: DanceDirector;
  private danceFocus?: number;
  /** 動作確認画面での固定カメラ。 */
  wideDance = false;
  private readonly handPositions = Array.from({ length: 12 }, () => new THREE.Vector3());
  private readonly contacts: THREE.Object3D[];
  private readonly frameSize = new THREE.Vector2(1, 1);
  private onAir = false;
  /** 映す前に、シェーダーとテクスチャを少しずつ用意する（進めるのはシーン側） */
  readonly shaders: ShaderWarmup;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    { studio, anchors, wardrobe, equipment, crew, portraits, skyline, main, sub, wool }: NewsModels,
    private readonly screens: NewsScreens,
    room: THREE.Texture
  ) {
    this.scene.background = new THREE.Color("#04060b");
    this.scene.environment = room;
    this.scene.environmentIntensity = 0.25;

    const city = this.track(plateTexture(skyline));
    const mainShirt = this.track(plateTexture(portraits));
    const [albedo, normal, roughness, jacquard] = wool.map((image, index) => {
      const cloth = this.track(plateTexture(image));
      cloth.wrapS = cloth.wrapT = THREE.RepeatWrapping;
      const data = index === 1 || index === 2;
      if (data) cloth.colorSpace = THREE.NoColorSpace;
      const woven = index === 3;
      if (woven) cloth.wrapS = cloth.wrapT = THREE.MirroredRepeatWrapping;
      return cloth;
    });
    const suiting = { albedo, normal, roughness, jacquard };
    const dress = (role: Person, images: PortraitImages) => {
      const views = this.track(plateTexture(images.views));
      const skin = this.track(plateTexture(images.skin));
      const portrait = { views, skin, suiting, shirt: role === "AnchorM" ? mainShirt : undefined };
      return (part: ModelPart) =>
        this.cached(
          `${role}:${part.materialName}`,
          () =>
            personMaterial(role, part, portrait, this.detailTextures()) ??
            this.createMaterial(part.materialName, part.color)
        );
    };
    this.disposables.push(screens);
    this.graphics.background = new THREE.Color("#0d1921");
    this.resultPanel = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(2, 2)),
      this.track(new THREE.MeshBasicMaterial({ map: this.screens.wall, toneMapped: false }))
    );
    this.graphicsCamera.position.z = 1;
    this.graphics.add(this.resultPanel);

    this.buildSet(studio, city);
    const cast = { human: anchors, wardrobe, equipment };
    this.anchors = {
      main: new NewsAnchor(cast, "main", dress("AnchorM", main)),
      sub: new NewsAnchor(cast, "sub", dress("AnchorF", sub)),
    };
    this.scene.add(this.anchors.main.group, this.anchors.sub.group);
    this.contacts = Object.values(this.anchors).flatMap(actor =>
      ["L", "R"].flatMap(side => ["Wrist", "Middle1", "Middle3"].map(name => actor.group.getObjectByName(name + side)!))
    );
    this.crew = crew ? new NewsCrew({ ...cast, human: crew.model }, dress("AD", crew.images)) : null;
    if (this.crew) {
      this.crew.group.position.copy(CREW_POSITION);
      // モデルは +Z を向いているので、キャスター（-Z）の方へ回す
      this.crew.group.rotation.y = Math.PI;
      this.scene.add(this.crew.group);
    }
    this.addLights();
    for (const actor of this.performers) if (actor) this.feet.push(shoeContacts(actor.group, actor === this.crew));

    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(1);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.lens);
    // 光のライン・照明のレンズ・ハローだけがにじむ程度に（明るさ 1 を超える所だけ。画面全体が霞まないよう弱めに）
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.09, 0.3, 1.18);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.shaders = new ShaderWarmup(renderer, this.scene, this.camera, target);
    this.shaders.add(this.scene);
  }

  lightDancers(depth: number, progress = 1) {
    const mix = (start: number, end: number) => THREE.MathUtils.lerp(start, end, progress);
    this.depth = mix(-0.55, depth);
    this.keys.forEach((light, i) => {
      const sign = i === 0 ? -1 : 1;
      const seat = SEAT_X[i === 0 ? "main" : "sub"];
      light.position.set(mix(seat + sign * 1.75, 2.06 * sign), mix(3.96, 4.14), mix(3.84, depth + 3.38));
      light.target.position.set(mix(seat, 0.51 * sign), mix(1.15, 1.04), mix(-0.55, depth - 0.06));
      light.angle = THREE.MathUtils.degToRad(mix(22, 26));
      light.penumbra = mix(0.6, 0.48);
      light.intensity = mix(36, i === 0 ? 38 : 23);
      light.shadow.radius = mix(1.6, 2.6);
      light.shadow.camera.near = mix(3, 2.5);
    });
  }

  private clearDance() {
    this.director?.close();
    this.director = undefined;
    this.danceFocus = undefined;
  }

  get performers() {
    return [this.anchors.main, this.anchors.sub, this.crew] as const;
  }

  /** 引っかからずに映せるか */
  get isReady() {
    return this.shaders.isIdle;
  }

  /** 大型ビジョンに出す写真・結果 */
  setInfo(info: NewsWallInfo) {
    this.info = info;
    this.screens.setInfo(info);
  }

  /**
   * カットを切り替える。話す人・顔の向き・ビジョンの中身もカットに合わせる
   * @param remaining 番組の残り時間（このカットを含む。カンペに書く）
   */
  setSegment(segment: NewsSegment, remaining: number, score?: Choreography): NewsSegment {
    this.clearDance();
    const dance = score && this.crew && segment.id === "closing" ? score : undefined;
    this.ending = dance ? { score: dance, start: segment.seconds } : undefined;
    this.segment = dance
      ? { ...segment, seconds: segment.seconds + walkOnSeconds + dance.tracks.length / dance.fps + lastPoseSeconds }
      : segment;
    this.segmentTime = 0;
    this.remainingAtStart = remaining;
    const single = segment.shot === "mainSingle" || segment.shot === "subSingle";
    this.screens.setMode(single ? "backdrop" : segment.wall);
    const { main, sub } = this.anchors;
    main.setSpeaking(segment.speaker === "main" && segment.shot !== "vtr");
    sub.setSpeaking(segment.speaker === "sub" && segment.shot !== "vtr");
    // ひとことの場面は 2 人で顔を見合わせる。それ以外は正面のカメラを見る（聞いている人は少し相手の方へ）
    const isTalk = segment.id === "comment";
    const closing = segment.id === "closing";
    main.setLook(isTalk ? 0.32 : !closing && segment.speaker === "sub" ? 0.12 : 0);
    sub.setLook(isTalk ? -0.42 : !closing && segment.speaker === "main" ? -0.12 : 0);
    this.updateCamera(0);
    return this.segment;
  }

  update(
    shotTime: number,
    action: NewsAction = "program",
    actionTime = shotTime,
    wind: NewsWind = studioAir,
    subHead?: Pick<NewsPose, "yaw" | "pitch" | "roll">
  ) {
    const dt = Math.max(0, shotTime - this.segmentTime);
    this.segmentTime = shotTime;
    const isClosing = this.segment?.id === "closing";
    const voice = isClosing && this.segment?.speaker;
    if (voice) this.anchors[voice].setSpeaking(shotTime < 1.9);
    const finale = this.ending && shotTime >= this.ending.start ? this.ending : undefined;
    if (finale) {
      const { score, start } = finale;
      const t = shotTime - start;
      this.director ??= new DanceDirector(this, score);
      const entering = t < walkOnSeconds;
      if (entering) {
        this.danceFocus = walkOn(this, t, dt, this.wideDance, this.director.first);
      } else {
        this.lightDancers(danceDepth);
        this.danceFocus = this.director.pose((t - walkOnSeconds) * score.fps, dt, this.wideDance, true);
      }
      this.contacts.forEach((joint, i) => joint.getWorldPosition(this.handPositions[i]));
      return;
    }
    if (this.director) this.clearDance();
    // 締めの挨拶のあと、カメラが引く間にお辞儀をする。
    const closing = isClosing && shotTime >= 1.9 && shotTime < 4.9;
    const anchors: NewsPose =
      action !== "program" ? sampleAction(action, actionTime) : closing ? sampleAction("bow", shotTime - 1.9) : neutral;
    const card = this.info?.cueCard(Math.max(0, this.remainingAtStart - this.segmentTime));
    const holder = action === "program" ? (this.info?.cueCardHolder ?? "AD") : "AD";
    for (const role of ["main", "sub"] as const) {
      const anchor = this.anchors[role];
      const holding = holder === role || anchors.holdCard;
      const trackHead = role === "sub" && action === "tpose" && subHead;
      const pose = trackHead ? { ...anchors, ...subHead } : anchors;
      if (card && holding) anchor.setCard(card);
      anchor.update(dt, holding ? { ...pose, holdCard: true } : pose, wind);
    }
    this.contacts.forEach((joint, i) => joint.getWorldPosition(this.handPositions[i]));
    if (this.crew) {
      const crewPose = sampleAction(action, actionTime, true);
      if (card && holder === "AD") this.crew.setCard(card);
      this.crew.update(dt, holder === "AD" ? crewPose : { ...crewPose, holdCard: false }, wind);
    }
    this.updateCamera(this.segmentTime);
  }

  render(focus?: number) {
    const results = this.segment?.shot === "wall" || (this.segment?.shot === "blooper" && !this.crew);
    if (results) {
      // Take the results graphics feed directly to air, at the actual screen resolution.
      this.renderer.render(this.graphics, this.graphicsCamera);
      return;
    }
    this.bounce.updateWall(this.screens.wall, this.depth);
    this.scene.updateMatrixWorld();
    // The mirror renders first, so it cannot rely on RenderPass to update
    // the main camera after the crane move or the first frame of a cut.
    this.camera.updateMatrixWorld();
    this.reflection.render(this.renderer, this.scene, this.camera, this.floors);
    this.expose(focus ?? this.danceFocus ?? this.camera.position.distanceTo(this.pose.target), false);
  }

  expose(distance: number, preview = true) {
    if (preview) this.bounce.updateWall(this.screens.wall, this.depth);
    for (const foot of this.feet) foot.update();
    this.lens.setCamera(this.camera, this.composer.readBuffer, distance, preview);
    this.composer.render();
  }

  setSize(width: number, height: number) {
    // Fullscreen and the compact player use different sampling densities.
    // Do not retain the pixel ratio in effect when the studio was loaded.
    const ratio = Math.min(this.renderer.getPixelRatio(), Math.sqrt(3_686_400 / (width * height)));
    this.frameSize.set(Math.floor(width * ratio), Math.floor(height * ratio));
    this.sizeTargets();
    this.camera.aspect = width / height;
    const panelAspect = WALL_ASPECT / this.camera.aspect;
    this.resultPanel.scale.set(Math.min(1, panelAspect), Math.min(1, 1 / panelAspect), 1);
    this.updateCamera(this.segmentTime);
  }

  /**
   * 描画先は放送中だけ本来の大きさで持つ。スタジオは発走時に読み込むが、ニュースまでは映さないので、
   * その間は 1 画素に畳んで GPU のメモリーをレースに空ける。確保し直す最初のコマは、切り替えの黒に隠れる。
   */
  setOnAir(onAir: boolean) {
    if (this.onAir === onAir) return;
    this.onAir = onAir;
    if (!onAir) {
      this.clearDance();
      this.ending = undefined;
    }
    this.sizeTargets();
  }

  dispose() {
    this.clearDance();
    this.shaders.dispose();
    for (const foot of this.feet) foot.dispose();
    this.anchors.main.dispose();
    this.anchors.sub.dispose();
    this.crew?.dispose();
    this.scene.remove(this.anchors.main.group, this.anchors.sub.group);
    this.crew?.group.removeFromParent();
    this.scene.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
      if (object instanceof THREE.SpotLight) object.dispose();
    });
    this.materials.forEach(material => material.dispose());
    this.disposables.forEach(item => item.dispose());
    this.reflection.dispose();
    this.lens.dispose();
    this.bloom.dispose();
    this.composer.dispose();
  }

  // ----- 内部 -----

  private sizeTargets() {
    const width = this.onAir ? this.frameSize.x : 1;
    const height = this.onAir ? this.frameSize.y : 1;
    this.composer.setSize(width, height);
    this.reflection.setSize(width, height);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private updateCamera(t: number) {
    const shot = this.segment?.shot ?? "opening";
    if (shot === "vtr") return;
    const [from, to, seconds] = SHOTS[shot];
    lerpPose(from, to, easeInOut(t / seconds), this.pose);
    // 縦長の画面では横が狭くなるので、画角を広げて 2 人が収まるようにする
    const narrow = this.camera.aspect < 1.2;
    this.camera.fov = narrow ? Math.min(70, this.pose.fov * 1.7) : this.pose.fov;
    this.camera.position.copy(this.pose.position);
    this.camera.lookAt(this.pose.target);
    this.camera.updateProjectionMatrix();
  }

  /** セットのノードを並べる。画面は画面ごとのテクスチャ、それ以外はマテリアル名で材質を決める */
  private buildSet(gltf: GLTF, city: THREE.Texture) {
    const screenTexture: Record<string, THREE.Texture> = {
      VideoWallScreen: this.screens.wall,
      SideScreenL: this.screens.side,
      SideScreenR: this.screens.side,
      FloorMonitorL: this.screens.floor,
      FloorMonitorR: this.screens.floor,
      TabletScreen: this.screens.floor,
    };
    for (const child of gltf.scene.children) {
      const node = takeNode(gltf, child.name);
      if (!node) continue;
      const group = new THREE.Group();
      group.name = child.name;
      group.position.copy(node.origin);
      for (const part of node.parts) {
        let material: THREE.Material;
        if (SCREEN_NODES.has(child.name)) {
          material = this.screenMaterial(child.name, screenTexture[child.name]);
        } else if (part.materialName === "CityBackdrop") {
          material = this.cached("CityBackdrop", () => {
            const m = new THREE.MeshBasicMaterial({ map: city });
            // 窓の外の夜景は自分で光っている（照明に左右されない）
            m.toneMapped = false;
            return m;
          });
        } else if (part.materialName === "DeskLogo" || child.name === "DeskLogo") {
          material = this.cached("DeskLogo", () => {
            const m = new THREE.MeshBasicMaterial({ map: this.screens.logo });
            m.color.setScalar(1.4);
            return m;
          });
        } else {
          material = this.material(part);
        }
        const mesh = new THREE.Mesh(part.geometry, material);
        const isFloor = part.materialName === "StageFloor" || part.materialName === "StudioFloor";
        mesh.receiveShadow = true;
        mesh.castShadow = !isFloor && !(material instanceof THREE.MeshBasicMaterial);
        if (isFloor) this.floors.push(mesh);
        group.add(mesh);
      }
      this.scene.add(group);
    }
  }

  private cached(name: string, create: () => THREE.Material) {
    let material = this.materials.get(name);
    if (!material) {
      material = create();
      this.materials.set(name, material);
    }
    return material;
  }

  private screenMaterial(node: string, texture: THREE.Texture) {
    return this.cached(`screen:${node}`, () => {
      const m = new THREE.MeshBasicMaterial({ map: texture });
      // LED の画面はまわりより明るい（トーンマップで沈まないよう 1 より大きく）
      m.toneMapped = false;
      return m;
    });
  }

  /** Blender のマテリアル名から材質を決める（同じ名前は共有） */
  private material(part: ModelPart): THREE.Material {
    const name = part.materialName;
    return this.cached(name, () => this.createMaterial(name, part.color));
  }

  private createMaterial(name: string, color: THREE.Color): THREE.Material {
    const glow = (hex: string, intensity: number) => {
      const m = new THREE.MeshBasicMaterial({ color: hex });
      m.color.multiplyScalar(intensity);
      return m;
    };
    const physical = (params: THREE.MeshPhysicalMaterialParameters) =>
      new THREE.MeshPhysicalMaterial({ color, ...params });
    const detail = this.detailTextures();
    switch (name) {
      // ----- 床 -----
      case "StageFloor":
      case "StudioFloor":
        return addFloorReflection(
          addDetail(physical({ roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.12, envMapIntensity: 0.25 }), {
            texture: detail.floor,
            period: 1.6,
            space: "world",
            color: `diffuseColor.rgb *= 0.78 + 0.44 * detail.r;
              diffuseColor.rgb += vec3(0.05, 0.06, 0.08) * smoothstep(0.75, 1.0, detail.g);`,
            roughness: `roughnessFactor = clamp(roughnessFactor * (0.55 + detail.b * 1.3), 0.04, 1.0);`,
            bump: 0.003,
          }),
          this.reflection,
          name === "StageFloor" ? 0.6 : 0.45
        );
      // ----- デスク -----
      case "DeskTop":
        return addDetail(physical({ color: "#b0c2ce", roughness: 0.2, clearcoat: 0.55, clearcoatRoughness: 0.13 }), {
          texture: detail.stone,
          period: 0.8,
          space: "world",
          declarations: DESK_CONTACT,
          uniforms: { uHands: { value: this.handPositions } },
          color: `diffuseColor.rgb *= mix(1.0, 0.78, smoothstep(0.56, 0.86, detail.r)) * (0.97 + 0.06 * detail.g);
            diffuseColor.rgb *= deskLight(vDetailPos.xz * 0.8);`,
          roughness: `roughnessFactor = clamp(roughnessFactor + (detail.b - 0.2) * 0.2, 0.05, 1.0);`,
          bump: 0.0008,
        });
      case "DeskWood":
      case "Hinoki":
        // 腰板は横に張った板（木目は横向き）、縦格子は縦の角材（木目は縦向き）
        return addDetail(
          physical({
            color: name === "DeskWood" ? "#925a37" : "#bc8651",
            roughness: 0.46,
            sheen: 0.09,
            sheenColor: new THREE.Color("#ffe2b8"),
          }),
          {
            texture: detail.wood,
            period: 0.5,
            space: "world",
            swizzle: name === "DeskWood" ? "yxz" : "xyz",
            color: `diffuseColor.rgb *= 0.8 + 0.36 * detail.r;
            diffuseColor.rgb *= 1.0 - 0.1 * detail.g;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.6, 0.48), detail.b);
            ${
              name === "DeskWood"
                ? `
              float flutes = 0.5 + 0.5 * cos(vDetailPos.y * 71.4);
              diffuseColor.rgb *= (0.58 + 0.42 * smoothstep(0.03, 0.31, flutes));
              diffuseColor.rgb *= 1.0 - 0.37 * smoothstep(1.36, 1.53, vDetailPos.x);
              detail.a += 0.78 * flutes;`
                : ""
            }`,
            roughness: `roughnessFactor *= 0.85 + 0.3 * detail.g;`,
            bump: 0.0015,
          }
        );
      case "DeskNavy":
      case "ScreenFrame":
      case "Mullion":
        return physical({ roughness: 0.32, metalness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.2 });
      case "WhiteFrame":
      case "Pot":
        return physical({ roughness: 0.4 });
      // ----- 光るもの（ブルームでにじむよう明るく） -----
      case "NeonLine":
        return glow("#a8dcff", 3.2);
      case "StageRim":
        return glow("#86c8ff", 3);
      case "Halo":
        return glow("#f4f8ff", 4);
      case "LightLens":
        return glow("#fff0d6", 6);
      case "SoftPanel":
        return glow("#f6f8ff", 2.6);
      // ----- 窓 -----
      case "Glass":
        return physical({
          color: "#9fb7d4",
          roughness: 0.04,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
          envMapIntensity: 1.2,
        });
      case "Prompter":
        return physical({ color: "#1b2330", roughness: 0.05, transparent: true, opacity: 0.7, envMapIntensity: 1.5 });
      // ----- 植栽 -----
      case "Moss":
        return addDetail(physical({ roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color("#a6c46a") }), {
          texture: detail.skin,
          period: 0.06,
          space: "world",
          color: `diffuseColor.rgb *= 0.7 + 0.6 * detail.g;`,
          bump: 0.004,
        });
      case "Leaf":
        return physical({ roughness: 0.6, side: THREE.DoubleSide });
      // ----- 機材・椅子・小物 -----
      case "Truss":
      case "LightBody":
      case "CameraBody":
      case "Tablet":
        return physical({ roughness: 0.45, metalness: 0.35 });
      case "Ceiling":
        return new THREE.MeshBasicMaterial({ color: "#020305" });
      case "ChairLeather":
        return addDetail(physical({ roughness: 0.66, clearcoat: 0.06, clearcoatRoughness: 0.62 }), {
          texture: detail.skin,
          period: 0.03,
          space: "object",
          roughness: `roughnessFactor = clamp(roughnessFactor + (0.5 - detail.g) * 0.4, 0.2, 0.8);`,
          bump: 0.002,
        });
      case "StaffPants":
        return addDetail(
          physical({ roughness: 0.86, sheen: 0.33, sheenColor: color.clone().lerp(new THREE.Color("#ffffff"), 0.14) }),
          {
            texture: detail.wool,
            period: 0.04,
            space: "object",
            color: `diffuseColor.rgb *= .93+.38*(detail.g-.5)+.33*(detail.r-.5);`,
            bump: 0.0008,
          }
        );
      case "Sneakers":
      case "Headset":
      case "Radio":
      case "Lanyard":
      case "PassCard":
      case "CueCover":
        return physical({ roughness: 0.6 });
      case "Tape":
        return physical({ roughness: 0.75, sheen: 0.3 });
      case "CuePaper":
        return physical({ roughness: 0.9 });
      case "CueSpiral":
      case "ChairMetal":
      case "Watch":
        return physical({ roughness: 0.15, metalness: 1 });
      case "Paper":
        return addDetail(physical({ roughness: 0.85, side: THREE.DoubleSide }), {
          texture: detail.stone,
          period: 1,
          space: "world",
          declarations: DESK_CONTACT,
          uniforms: { uHands: { value: this.handPositions } },
          color: `vec2 sheet = vDetailPos.xz;
            float line = abs(fract(sheet.y * 120.0) - 0.5);
            float ink = (1.0 - smoothstep(0.07, 0.23, line)) * (1.0 - smoothstep(0.3, 0.8, fwidth(sheet.y) * 120.0));
            float margin = 1.0 - smoothstep(0.067, 0.086, abs(abs(sheet.x) - 0.85));
            diffuseColor.rgb *= deskLight(sheet) * (1.0 - 0.48 * ink * margin);`,
        });
      // ----- キャスター -----
      case "MouthInner":
        return physical({ roughness: 0.86, envMapIntensity: 0.04, specularIntensity: 0.08 });
      case "Teeth":
        return addDetail(physical({ roughness: 0.38, envMapIntensity: 0.06, specularIntensity: 0.16 }), {
          texture: detail.skin,
          space: "object",
          period: 0.013,
          color: `vec3 dental=vDetailPos*.013;
            float depth=smoothstep(.074,.101,dental.z);
            float anterior=1.-smoothstep(.012,.023,abs(dental.x));
            float visibility=depth*(.08+.92*anterior);
            diffuseColor.rgb*=mix(vec3(.018,.005,.006),vec3(.59,.55,.5),visibility);
            totalEmissiveRadiance+=vec3(.049,.042,.035)*visibility;`,
        });
      default:
        return physical({ roughness: 0.6 });
    }
  }

  private detailCache: Record<string, THREE.Data3DTexture> | null = null;

  /** 質感の 3D テクスチャ（最初に要ったときに 1 回だけ作る） */
  private detailTextures() {
    if (!this.detailCache) {
      this.detailCache = {
        floor: this.track(createVolumeTexture("studioFloor")),
        stone: this.track(createVolumeTexture("deskStone")),
        wood: this.track(createVolumeTexture("hinoki")),
        wool: this.track(createVolumeTexture("wool")),
        hair: this.track(createVolumeTexture("hair")),
        skin: this.track(createVolumeTexture("skin")),
      };
    }
    return this.detailCache as Record<"floor" | "stone" | "wood" | "wool" | "hair" | "skin", THREE.Data3DTexture>;
  }

  /**
   * スタジオの照明。キャスターそれぞれに正面上からのキーライト（影あり）、カメラ側からの柔らかいフィル、
   * 後ろ上からの逆光（髪と肩の輪郭を光らせる）、背後の LED ビジョンからの青い照り返し。
   * Why not: フィルと照り返しを面光源（RectAreaLight）にすると柔らかいが、計算に使う表（約 300KB）を読み込むことになるので、
   * 向きを持つ光と広く柔らかいスポットで代える
   */
  private addLights() {
    this.scene.add(this.bounce);
    for (const role of ["main", "sub"] as const) {
      const x = SEAT_X[role];
      const key = new THREE.SpotLight("#fff2e2", 36, 14);
      key.castShadow = true;
      key.shadow.mapSize.set(1536, 1536);
      key.shadow.bias = -0.0002;
      key.shadow.normalBias = 0.00145;
      key.shadow.camera.far = 9;
      this.keys.push(key);
      this.scene.add(key, key.target);

      const rim = new THREE.SpotLight("#dfe9ff", 40, 10, THREE.MathUtils.degToRad(26), 0.7, 2);
      rim.position.set(x - Math.sign(x) * 1.2, 4.3, -3.0);
      rim.target.position.set(x, 1.3, -0.5);
      this.scene.add(rim, rim.target);
    }
    // 放送開始時と追加演出からの復帰に同じ照明位置を使う。
    this.lightDancers(danceDepth, 0);
    // カメラ側からのフィル（顔の影を浅くする）
    const fill = new THREE.DirectionalLight("#f3f6ff", 0.46);
    fill.position.set(0, 2.2, 4.6);
    fill.target.position.set(0, 1.2, -0.5);
    this.scene.add(fill, fill.target);
    // AD はキーライトの外でセットの方を向く。プロンプターの脇から柔らかく照らす。
    const cue = new THREE.SpotLight("#fff4e9", 23, 6, THREE.MathUtils.degToRad(22), 0.8, 2);
    cue.position.set(-1.8, 2.55, 1.55);
    cue.target.position.set(CREW_POSITION.x, 1.42, CREW_POSITION.z);
    cue.castShadow = true;
    cue.shadow.mapSize.set(1024, 1024);
    cue.shadow.bias = -0.00012;
    cue.shadow.normalBias = 0.0015;
    cue.shadow.radius = 1.5;
    cue.shadow.camera.near = 0.3;
    cue.shadow.camera.far = 6;
    this.scene.add(cue, cue.target);
    // LED ビジョンの照り返し（背中と髪の後ろがうっすら青くなる）
    const spill = new THREE.SpotLight("#4f86ff", 7, 9, THREE.MathUtils.degToRad(70), 1, 2);
    spill.position.set(0, 2.15 + STAGE_TOP, -3.0);
    spill.target.position.set(0, 1.2, 0);
    this.scene.add(spill, spill.target);
  }
}
