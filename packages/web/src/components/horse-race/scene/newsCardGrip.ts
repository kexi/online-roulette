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
      [-14, -2.88, 44, 15],
      [4, 54.94, 45, 19],
      [-1, 70.08, 36, 13],
      [5, 59.13, 55, 13],
      [5, 59.3, 50, 27],
    ];
    const left: Fingering = [
      [-16, 1.95, 44, 15],
      [3, 67.66, 31, 10],
      [2, 57.63, 53, 14],
      [3, 62.13, 41, 23],
      [-4, 45.16, 58, 36],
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
  const x = crew ? (isLeft ? 0.018 : 0.019) : 0.006;
  const height = crew ? (isLeft ? -0.065 : -0.032) : -0.026 + hand.sign * offset;
  const z = crew ? (isLeft ? -0.077 : -0.075) : -0.09;
  return (card: THREE.Group, goal: THREE.Vector3, rotation: THREE.Quaternion) => {
    // 紙の幅が変わっても、指の長さと手首から端までの距離は変えない。
    goal.set(hand.sign * (0.2 * card.scale.x + x * scale), height * scale, z * scale);
    if (crew) goal.applyQuaternion(boardTilt);
    goal.applyQuaternion(card.quaternion).add(card.position);
    rotation.multiplyQuaternions(card.quaternion, pose.wrist);
    return pose.fingers;
  };
}
