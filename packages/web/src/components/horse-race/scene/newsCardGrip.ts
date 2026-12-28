import * as THREE from "three";

interface Hand {
  sign: number;
  fingers: THREE.Bone[];
  palm: THREE.Quaternion;
  open: THREE.Quaternion[];
}

// GLBの指腹の頂点と、紙面・裏表紙の距離から求めた角度（度）。
// 左右で初期姿勢が違うため、指の付け根の曲げ角だけは別々に合わせる。
//                 開き   右手   左手   第2節  第3節
const angles = [
  [-12, 12.11, 11.78, 44, 15.4],
  [-3, 68.39, 68.75, 39, 19],
  [-1, 67.96, 68.34, 39, 20],
  [1, 58.85, 58.54, 43, 23],
  [3, 40.95, 39.65, 46, 34],
];
const rad = Math.PI / 180;

function cardPose(hand: Hand) {
  const { sign, palm, open } = hand;
  const wrist = new THREE.Quaternion()
    .setFromEuler(new THREE.Euler(-5 * rad, -73 * sign * rad, -90 * sign * rad, "YXZ"))
    .multiply(palm);
  const frame = palm.clone();
  const fingers = open.map((rotation, i) => {
    const base = i % 3 === 0;
    if (base) frame.copy(palm);
    const [spread, right, left, middle, end] = angles[Math.floor(i / 3)];
    const bend = base ? (sign > 0 ? left : right) : i % 3 === 1 ? middle : end;
    const turn = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(bend * rad, 0, base ? sign * spread * rad : 0, "ZXY")
    );
    // 握った手が初期姿勢なので、親節を伸ばした座標系に戻してから各節を曲げる。
    const joint = frame.clone().invert().multiply(turn);
    return joint.multiply(frame.multiply(rotation));
  });
  return { wrist, fingers };
}

const poses = new WeakMap<Hand, ReturnType<typeof cardPose>>();

export function gripCueCard(
  card: THREE.Group,
  hand: Hand,
  sub: boolean,
  goal: THREE.Vector3,
  rotation: THREE.Quaternion
) {
  const pose = poses.get(hand) ?? cardPose(hand);
  poses.set(hand, pose);
  // 紙の幅が変わっても、指の長さと手首から端までの距離は変えない。
  const scale = sub ? 0.86 / 0.94 : 1;
  goal.set(hand.sign * (0.2 * card.scale.x + 0.006 * scale), -0.026 * scale, -0.09 * scale);
  goal.applyQuaternion(card.quaternion).add(card.position);
  rotation.multiplyQuaternions(card.quaternion, pose.wrist);
  for (const [i, bone] of hand.fingers.entries()) bone.quaternion.copy(pose.fingers[i]);
}
