import * as THREE from "three";
import type { CastAssets } from "./newsWardrobe";
import { takeNode, type ModelPart } from "./models";

export type Person = "AnchorM" | "AnchorF" | "AD";
export type PersonMaterial = (part: ModelPart) => THREE.Material;

export interface Articulation {
  lips?: number;
  brows?: number;
  cheek?: number;
  reveal?: number;
  alert?: number;
  concern?: number;
  tighten?: number;
}

const expressions = [
  "Blink",
  "Speech",
  "Smile",
  "Round",
  "Wide",
  "Brow",
  "Focus",
  "Cheek",
  "Reveal",
  "Alert",
  "Concern",
  "Tighten",
] as const;
const { clamp, smoothstep } = THREE.MathUtils;

// 瞼が下りる時間より開ききる時間が長い。発話や注視の拍と独立に一度だけ閉じる。
export function blinkWeight(seconds: number) {
  return smoothstep(seconds, 0, 0.07) * (1 - smoothstep(seconds, 0.074, 0.224));
}
type FaceRig = Record<(typeof expressions)[number], number>;

/** GNM の表情は顔のほか、眼球・歯列・舌にも同じ時刻で適用する。 */
export class NewsHead extends THREE.Bone {
  private gaze?: THREE.Vector2;
  private blink = 0;
  private down = 0;
  private alert = 0;
  private readonly expressions: { weights: number[]; targets: FaceRig }[] = [];

  constructor(files: CastAssets, person: Person, body: THREE.Vector3, material: PersonMaterial) {
    super();
    this.name = `${person}_Head`;
    const parts = ["Head", "Hair", "Strands"];
    if (person === "AnchorF") parts.push("Jewelry");
    if (person === "AD") parts.push("Headset", "Microphone");
    for (const name of parts) {
      const worn = ["Jewelry", "Headset", "Microphone"].includes(name);
      const node = takeNode(worn ? files.equipment : files.human, `${person}_${name}`);
      if (!node) throw new Error(`Missing ${person}_${name}`);
      const face = name === "Head";
      if (face) this.position.copy(node.origin).sub(body);
      for (const part of node.parts) {
        const strands = name === "Strands";
        const geometry = strands ? strandGeometry(part.geometry) : part.geometry;
        const MeshType = part.materialName === "Face" ? THREE.SkinnedMesh : THREE.Mesh;
        const surface = material(part);
        if (part.materialName === "Cornea") this.gaze = surface.userData.gaze;
        const mesh = new MeshType(geometry, surface);
        mesh.userData.layer = name === "Microphone" ? "mic" : worn ? "equipment" : face ? "body" : "hair";
        mesh.name = part.materialName;
        mesh.castShadow = !strands;
        mesh.receiveShadow = true;
        this.add(mesh);
        if (!face) continue;
        const weights = mesh.morphTargetInfluences;
        const targets = part.morphTargetDictionary;
        const missing = !targets || expressions.some(key => targets[key] === undefined);
        if (!weights || missing) throw new Error(`Missing GNM expressions on ${person} ${mesh.name}`);
        mesh.morphTargetDictionary = { ...targets };
        this.expressions.push({ weights, targets: targets as FaceRig });
      }
    }
  }

  setGaze(yaw: number, down: number) {
    this.gaze?.set(0.36 * yaw, -0.31 * down);
    this.down = clamp(down / 1.4, -1, 1);
    this.followGaze();
  }

  // 手動視線は表情の後、放送の視線は表情の前に設定される。
  // 前フレームの重みを足すと、同じ視線でも数秒で閉眼してしまう。
  private followGaze() {
    const lid = this.blink + 0.16 * Math.max(0, this.down) * (1 - this.blink);
    for (const { weights, targets } of this.expressions) {
      weights[targets.Blink] = lid;
      weights[targets.Alert] = (1 - lid) * clamp(this.alert - 0.26 * this.down, 0, 1);
    }
  }

  setExpression(openness: number, closure: number, cornerLift = 0, articulation?: Articulation) {
    const lips = articulation?.lips ?? 0;
    const brows = articulation?.brows ?? 0;
    const smile = clamp(cornerLift, 0, 1);
    const jaw = clamp(openness, 0, 1);
    const cheek = articulation?.cheek ?? 0.76 * smile;
    const concern = clamp(articulation?.concern ?? 0, 0, 1);
    const tighten = clamp(articulation?.tighten ?? -0.55 * brows, 0, 1);
    const reveal = articulation?.reveal ?? smile * smoothstep(jaw, 0.05, 0.59);
    const effort = 1 - 0.47 * concern - 0.17 * tighten;
    this.blink = clamp(closure, 0, 1);
    this.alert = articulation?.alert ?? 0.34 * Math.max(0, brows);
    this.followGaze();
    // まばたきの間も口角と歯列はそのまま。瞼に重なる筋肉だけを緩める。
    for (const { weights, targets } of this.expressions) {
      weights[targets.Speech] = jaw;
      weights[targets.Smile] = smile;
      weights[targets.Cheek] = clamp(cheek, 0, 1) * (1 - 0.09 * this.blink);
      weights[targets.Reveal] = Math.min(clamp(reveal, 0, 1), effort) * smoothstep(jaw, 0.015, 0.18);
      weights[targets.Concern] = concern;
      weights[targets.Tighten] = tighten * (1 - this.blink);
      weights[targets.Round] = clamp(lips, 0, 1);
      weights[targets.Wide] = clamp(-lips, 0, 1);
      weights[targets.Brow] = clamp(brows, 0, 1);
      weights[targets.Focus] = clamp(-brows, 0, 1);
    }
  }
}

// 1 本分の中心線と接線から近傍の毛を GPU で生やす。GPU への転送はガイドだけ。
function strandGeometry(source: THREE.BufferGeometry) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(source.index);
  for (const [key, attribute] of Object.entries(source.attributes)) geometry.setAttribute(key, attribute);
  geometry.instanceCount = 18;
  return geometry;
}
