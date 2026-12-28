import { describeShuffled } from "./fairnessHelpers";

// いちばん強く打ち続けたとき
describeShuffled({ options: 5, power: 1, quick: false, seed: 52 });
