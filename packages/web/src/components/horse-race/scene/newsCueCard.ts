import * as THREE from "three";
import { takeNode } from "./models";
import type { Person, PersonMaterial } from "./newsHead";
import type { CastAssets } from "./newsWardrobe";
import { createCueCardTexture } from "./newsCueCardTextures";
import { createCuePaperBump } from "./newsCuePaper";
import { bindCueShadow } from "./newsCueShadow";

export interface CueCardText {
  lines: string[];
  accent: number[];
}

/** 同じスケッチブックの型を使い、紙面の内容と揺れは持ち主ごとに分ける。 */
export class NewsCueCard extends THREE.Group {
  readonly restOrigin: THREE.Vector3;
  // ADとキャスターは逆向き。暗い側でも読めるように回り込み分にも紙とインクの色を使う。
  private readonly page = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0.66, 0.66, 0.65),
    roughness: 0.98,
    bumpScale: 0.00085,
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
  });
  private readonly restTilt: number;
  private readonly cover: THREE.Material;
  private pageKey = "";
  private flip = 0;

  constructor(files: CastAssets, person: Person, material: PersonMaterial) {
    super();
    this.name = person + "_Card";
    this.userData.layer = "equipment";
    const book = takeNode(files.equipment, "CueCard");
    const sheet = takeNode(files.equipment, "CueCardPage");
    const crew = person === "AD";
    if (!book || !sheet) throw new Error("Missing cue card");
    this.restOrigin = book.origin;
    this.restTilt = crew ? 0 : -THREE.MathUtils.degToRad(10);
    for (const node of [book, sheet]) {
      for (const part of node.parts) {
        const mesh = new THREE.Mesh(part.geometry, node === sheet ? this.page : material(part));
        mesh.name = part.materialName;
        mesh.position.subVectors(node.origin, book.origin);
        // AD の握りは紙を10度傾けた状態で収録済み。キャスターは紙面の
        // 座標で左右の指を解くので、傾斜は本体の回転で一度だけ与える。
        mesh.rotation.x = -this.restTilt;
        mesh.castShadow = mesh.receiveShadow = true;
        this.add(mesh);
      }
    }
    this.visible = crew;
    this.scale.setScalar(crew ? 1 : person === "AnchorF" ? 0.82 : 0.89);
    this.cover = bindCueShadow(this, this.page, crew);
  }

  setText(text: CueCardText) {
    const key = JSON.stringify([text.lines, text.accent]);
    const unchanged = key === this.pageKey;
    if (unchanged) return;
    const first = this.pageKey === "";
    this.pageKey = key;
    this.page.map?.dispose();
    // 紙を小さくしても手は同じ比率では縮まない。文字の両脇に約5cmずつ空ける。
    const margin = 0.05 / (0.4 * this.scale.x);
    this.page.map = createCueCardTexture(text.lines, { accent: text.accent, margin });
    this.page.emissiveMap = this.page.map;
    this.page.bumpMap ??= createCuePaperBump();
    this.page.needsUpdate = true;
    if (!first) this.flip = 1;
  }

  move(dt: number, time: number, cue: number, raise = 0) {
    this.flip = Math.max(0, this.flip - dt * 2.2);
    const shake = Math.sin(this.flip * 18) * this.flip;
    this.rotation.set(
      this.restTilt - 0.16 * cue - 0.045 * this.flip + Math.sin(time * 1.3) * 0.012,
      0,
      0.054 * raise + shake * 0.025 + Math.sin(time * 0.8) * 0.01
    );
    return shake;
  }

  dispose() {
    this.page.map?.dispose();
    this.page.bumpMap?.dispose();
    this.page.dispose();
    this.cover.dispose();
  }
}
