import { neutral, type NewsPose } from "./newsActions";
import { NewsSkeleton } from "./newsSkeleton";
import { ClothClock } from "./newsClothClock";
import { NewsDynamics } from "./newsDynamics";
import { bindRadioContact, bindStrapShadow } from "./newsEquipment";
import { NewsTissue } from "./newsTissue";
import * as THREE from "three";
import { newsCast } from "./newsCast";
import { stillAir, type NewsWind } from "./newsWind";
import { dressBody, type CastAssets } from "./newsWardrobe";
import type { ModelPart } from "./models";
import { blinkWeight, NewsHead } from "./newsHead";
import { NewsCueCard, type CueCardText } from "./newsCueCard";

export class NewsCrew {
  readonly group = new THREE.Group();
  private readonly head: NewsHead;
  private readonly dynamics: NewsDynamics;
  readonly clothClock = new ClothClock(false);
  private readonly tissue: NewsTissue;
  private readonly rig: NewsSkeleton;
  private readonly card: NewsCueCard;
  private readonly seatRadio?: (dt: number) => void;
  private readonly cardHeight: number;
  private time = 0;

  constructor(files: CastAssets, material: (part: ModelPart) => THREE.Material) {
    const bodyOrigin = dressBody(files, "AD", this.group, material);
    this.group.name = "AD";
    bindStrapShadow(this.group);
    this.head = new NewsHead(files, "AD", bodyOrigin, material);
    this.dynamics = new NewsDynamics("AD", this.group, this.head);
    this.card = new NewsCueCard(files, "AD", material);
    this.card.position.copy(this.card.restOrigin).sub(bodyOrigin);
    this.group.add(this.card);
    this.cardHeight = this.card.position.y - 0.038;
    this.rig = new NewsSkeleton(files, "AD", this.group, this.head, this.card);
    this.seatRadio = bindRadioContact(this.group);
    this.tissue = new NewsTissue(this.group, "AD");
  }

  /** カンペに書くこと。変わったときだけ描き直し、めくった勢いで少し揺らす */
  setCard(text: CueCardText) {
    this.card.setText(text);
  }

  resume() {
    this.clothClock.reset();
    this.dynamics.resume();
    this.tissue.resume();
  }

  update(dt: number, pose: NewsPose = neutral, wind: NewsWind = stillAir) {
    this.time += dt;
    const t = this.time;
    const performance = newsCast.AD.performance;
    // キャスターの方を見ながら、時計（番組の残り）を気にして少し体を揺らす
    this.head.rotation.set(pose.pitch + Math.sin(t * 0.9) * 0.03, pose.yaw + Math.sin(t * 0.4) * 0.08, 0);
    const blink = blinkWeight((t + 0.85) % performance.blinkInterval);
    this.head.setGaze(pose.yaw - performance.glance * Math.sin(0.9 * t), pose.down + pose.cue);
    const [speech, closure, cornerLift] = pose.dance?.expression ?? [];
    const smile = cornerLift ?? 0.54 * pose.raise;
    const brows = pose.dance ? 0.31 * smile : 0.33 * pose.raise - 0.66 * pose.cue;
    this.head.setExpression(speech ?? 0, Math.max(blink, closure ?? 0), smile, { brows });
    const shake = this.card.move(dt, t, pose.cue, pose.raise);
    const breath = Math.sin(t * performance.breathRate);
    this.card.position.y = this.cardHeight + Math.sin(t * 1.1) * 0.004 - 0.146 * pose.cue - 0.066 * pose.raise;
    this.card.visible = !pose.dance;
    this.rig.update(breath, pose);
    const step = this.clothClock.sample(dt, pose, wind, this.card.visible);
    const simulate = step !== undefined;
    if (simulate) {
      const detail = this.clothClock.detail;
      const follow = detail === "follow";
      if (!follow) this.tissue.update(step);
      this.dynamics.update(step, breath, shake + pose.raise + pose.cue, wind, follow);
      this.rig.settleHem(detail);
    }
    this.seatRadio?.(dt);
  }

  dispose() {
    this.rig.dispose();
    this.card.dispose();
    this.group.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
}
