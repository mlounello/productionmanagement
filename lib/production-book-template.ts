import { createHash } from "node:crypto";
import { z } from "zod";
import { bookReportTypes, bookSections } from "./production-operations";
import { showKinds, showPhases } from "./production-show-running";

export const productionBookTemplate = z.object({
  report_types: z.array(z.enum(bookReportTypes)).max(3),
  audiences: z.array(z.object({
    slug: z.string().min(1).max(80),
    name: z.string().min(1).max(150),
    sections: z.array(z.enum(bookSections)).max(bookSections.length),
    role_groups: z.array(z.string()),
    departments: z.array(z.string()),
  })).max(40).default([]),
  show_steps: z.array(z.object({
    kind: z.enum(showKinds),
    phase: z.enum(showPhases),
    position: z.number().int().min(0).max(100000),
    department: z.string().max(120),
    reference: z.string().max(120),
    title: z.string().min(1).max(180),
    instructions: z.string().max(4000),
  })).max(100).default([]),
});

export function productionBookTemplateVersion(configuration: unknown) {
  return createHash("sha256").update(JSON.stringify(configuration)).digest("hex");
}
