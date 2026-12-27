import { describeShuffled } from "./fairnessHelpers";

// 強さも毎回変えて
describeShuffled({ options: 12, power: "mixed", quick: false, seed: 54 });
