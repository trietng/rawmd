import { commonMarkCodec } from "@/core/dialects/ir/codecs/commonmark-codec";
import { discordCodec } from "@/core/dialects/ir/codecs/discord-codec";
import { githubCodec } from "@/core/dialects/ir/codecs/github-codec";
import { obsidianCodec } from "@/core/dialects/ir/codecs/obsidian-codec";
import { pandocCodec } from "@/core/dialects/ir/codecs/pandoc-codec";
import { redditCodec } from "@/core/dialects/ir/codecs/reddit-codec";
import { royalRoadCodec } from "@/core/dialects/ir/codecs/royalroad-codec";
import type { DialectCodec } from "@/core/dialects/ir/ir-types";
import type { DialectId } from "@/core/dialects/types";

export const DIALECT_CODECS: Record<DialectId, DialectCodec> = {
  commonmark: commonMarkCodec,
  github: githubCodec,
  reddit: redditCodec,
  obsidian: obsidianCodec,
  discord: discordCodec,
  pandoc: pandocCodec,
  royalroad: royalRoadCodec,
};

export function getDialectCodec(id: DialectId): DialectCodec {
  return DIALECT_CODECS[id];
}
