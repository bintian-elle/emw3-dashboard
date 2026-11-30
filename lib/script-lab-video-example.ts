import type { LocalizedText } from "./script-lab-project";
import type { CombinationElement } from "./script-lab-sample-batch";

export const googleVideoExampleBatch = "biceek-google-video";

export type VideoExample = {
  youtubeId: string;
  title: LocalizedText;
  performance: {
    start: string;
    end: string;
    impressions: number;
    spend: number;
    purchases: number;
    purchaseValue: number;
  };
  analysis?: {
    basis?: LocalizedText;
    combination: { dimension: LocalizedText; value: LocalizedText }[];
    matchedVariables?: (CombinationElement & { evidence: LocalizedText })[];
    hook: LocalizedText;
    script: LocalizedText;
    storyboard: { time: string; visual: LocalizedText; copy: LocalizedText }[];
    rationale: LocalizedText;
  };
};
