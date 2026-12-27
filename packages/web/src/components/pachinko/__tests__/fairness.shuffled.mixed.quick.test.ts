import { describeShuffled } from "./fairnessHelpers";

// 強さも毎回変え、時短モードで
describeShuffled({ options: 6, power: "mixed", quick: true, seed: 53 });
