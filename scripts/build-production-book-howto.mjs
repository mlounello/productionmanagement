// Generates docs/production-book-redesign/HOW-TO.md from lib/production-book-help.ts (the single source).
// Run: node --experimental-strip-types scripts/build-production-book-howto.mjs
import { writeFileSync } from "node:fs";
import { bookGuides } from "../lib/production-book-help.ts";

const lines = ["# ProdMind Production Book: how-to guide", "",
  "Written for someone using the Production Book for the first time. This file is generated from `lib/production-book-help.ts`; edit that file, not this one.", "",
  "## Contents", "", ...bookGuides.map((guide, index) => `${index + 1}. [${guide.title}](#${guide.id})`), ""];
for (const guide of bookGuides) {
  lines.push(`## ${guide.title} {#${guide.id}}`, "", `*For: ${guide.who}.* ${guide.summary}`, "",
    ...guide.steps.map((step, index) => `${index + 1}. ${step}`), "");
  if (guide.good_to_know?.length) lines.push("**Good to know**", "", ...guide.good_to_know.map(note => `- ${note}`), "");
}
writeFileSync(new URL("../docs/production-book-redesign/HOW-TO.md", import.meta.url), lines.join("\n"));
console.log(`Wrote ${bookGuides.length} guides.`);
