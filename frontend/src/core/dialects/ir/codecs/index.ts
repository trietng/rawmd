import { commonMarkCodec } from "@/core/dialects/ir/codecs/commonmark-codec";
import { githubCodec } from "@/core/dialects/ir/codecs/github-codec";
import { redditCodec } from "@/core/dialects/ir/codecs/reddit-codec";
import { royalRoadCodec } from "@/core/dialects/ir/codecs/royalroad-codec";
import type { DialectCodec } from "@/core/dialects/ir/ir-types";
import type { DialectId } from "@/core/dialects/types";

export const DIALECT_CODECS: Record<DialectId, DialectCodec> = {
  commonmark: commonMarkCodec,
  github: githubCodec,
  reddit: redditCodec,
  royalroad: royalRoadCodec,
};

export function getDialectCodec(id: DialectId): DialectCodec {
  return DIALECT_CODECS[id];
}
