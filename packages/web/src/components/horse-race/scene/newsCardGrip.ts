import * as THREE from "three";
import type { Person } from "./newsHead";
import { flexFingers, type Hand, type Fingering } from "./newsHandPose";

const rad = Math.PI / 180;
const boardTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -10 * rad);

function cardPose(hand: Hand, crew: boolean) {
  const { sign, palm } = hand;
  // 左右の前腕から中指にかけて角度を連続させる。原寸の台本は厚みが
  // 違うため、カメラに対して一様に開くと端を小指が突き抜ける。
  const isLeft = sign > 0;
  if (crew) {
    const right: Fingering = [
      [-13, 7.81, 29, 8],
      [1, 56.07, 45, 20],
      [0.65, 69.43, 36, 13],
      [4.8, 63.19, 49, 11],
      [6.2, 60.68, 48, 24],
    ];
    const left: Fingering = [
      [-13, 7.5, 32, 9],
      [-1.2, 67.71, 33, 10],
      [0, 63.17, 44, 16],
      [4.8, 63.66, 39, 18],
      [4.1, 50.88, 50, 26],
    ];
    const [yaw, pitch, roll] = isLeft ? [-86, -12, -76] : [-81, 1, -66];
    const wrist = new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(pitch * rad, yaw * sign * rad, roll * sign * rad, "YXZ"))
      .multiply(palm)
      // ADのモデルだけ、紙の傾きがグループではなく形状に焼き込まれている。
      .premultiply(boardTilt);
    return { wrist, fingers: flexFingers(hand, isLeft ? left : right, true) };
  }
  // 指腹は紙面、親指は裏表紙に接する。
  // 小指は中央の節を深く曲げ、爪先を付けた時に指の根元が紙の縁に食い込むのを防ぐ。
  const right: Fingering = [
    [-12, 12.11, 44, 15.4],
    [-4.5, 68.34, 39, 19],
    [-1.25, 67.92, 39, 20],
    [0.7, 58.8, 43, 23],
    [2.35, 37.45, 50.5, 34],
  ];
  const left: Fingering = [
    [-12, 11.78, 44, 15.4],
    [-1.9, 68.73, 39, 19],
    [-0.4, 68.32, 39, 20],
    [1.4, 58.52, 43, 23],
    [4, 36.23, 50.5, 34],
  ];
  const wrist = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(-5 * rad, -73 * sign * rad, -90 * sign * rad, "YXZ"))
    .multiply(palm);
  const fingers = flexFingers(hand, sign > 0 ? left : right);
  return { wrist, fingers };
}

export function gripCueCard(hand: Hand, role: Person) {
  const crew = role === "AD";
  const sub = role === "AnchorF";
  const pose = cardPose(hand, crew);
  const scale = sub ? 0.86 / 0.94 : 1;
  // 高い側で支え、低い側は少し下から押さえる。めくっても手の位置は紙面基準。
  const offset = sub ? 0.013 : -0.016;
  const isLeft = hand.sign > 0;
  const x = crew ? (isLeft ? 0.0131 : 0.0168) : 0.0036;
  const height = crew ? (isLeft ? -0.065 : -0.032) : -0.026 + hand.sign * offset;
  const z = crew ? (isLeft ? -0.077 : -0.075) : -0.09;
  const local = crew ? boardTilt.clone().invert().multiply(pose.wrist) : pose.wrist;
  return {
    plane: new THREE.Matrix4().makeRotationFromQuaternion(local),
    pressure: 0,
    size: 1,
    hold(card: THREE.Group, goal: THREE.Vector3, rotation: THREE.Quaternion) {
      // 紙の幅が変わっても、指の長さと手首から端までの距離は変えない。
      goal.set(hand.sign * (0.2 * card.scale.x + x * scale), height * scale, z * scale);
      this.size = card.scale.x;
      this.plane.setPosition(goal);
      if (crew) goal.applyQuaternion(boardTilt);
      goal.applyQuaternion(card.quaternion).add(card.position);
      rotation.multiplyQuaternions(card.quaternion, pose.wrist);
      return pose.fingers;
    },
  };
}
