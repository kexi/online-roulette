import { describeShuffled } from "./fairnessHelpers";

// いちばん弱く打ち続けたとき
describeShuffled({ options: 2, power: 0, quick: true, seed: 51 });
