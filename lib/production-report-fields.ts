import { z } from "zod";

export const bookReportDefaults = z.object({
  rehearsalPlan:z.string().max(4000).default(""),
  performanceHandoff:z.string().max(4000).default(""),
});

const reportFollowUp = z.object({
  text:z.string().trim().min(1).max(10000),
  status:z.enum(["open","complete"]).default("open"),
  owner_id:z.string().uuid().optional(),
  due_on:z.string().date().optional(),
});
export const reportFollowUps = z.array(reportFollowUp).max(20);

export const reportDepartments = [
  "Direction", "Stage Management", "Scenic", "Props", "Costumes",
  "Lighting", "Sound", "Projections", "Hair and Makeup", "Front of House", "Publicity", "Other",
] as const;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const clockMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const timing = z.object({
  label: z.string().trim().min(1).max(100),
  kind: z.enum(["act", "intermission"]),
  up: time,
  down: time,
});

export const productionReportFields = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rehearsal"),
    number: z.number().int().min(1).max(9999).optional(),
    planned: z.string().max(8000),
    actual: z.string().max(8000),
    present: z.string().max(4000),
    exceptions: z.string().max(4000),
    handoff: z.string().max(4000),
  }),
  z.object({
    type: z.literal("performance"),
    number: z.number().int().min(1).max(9999).optional(),
    houseCount: z.number().int().min(0).max(100000).optional(),
    houseCapacity: z.number().int().min(1).max(100000).optional(),
    timings: z.array(timing).max(12),
    substitutions: z.string().max(4000),
    technicalExceptions: z.string().max(8000),
    houseNotes: z.string().max(4000),
    handoff: z.string().max(4000),
  }),
]).superRefine((fields, context) => {
  if (fields.type !== "performance") return;
  if (fields.houseCount !== undefined && fields.houseCapacity !== undefined && fields.houseCount > fields.houseCapacity) {
    context.addIssue({ code: "custom", message: "House count exceeds the stated capacity." });
  }
  let previousEnd = -1;
  let dayOffset = 0;
  for (const segment of fields.timings) {
    let start = clockMinutes(segment.up) + dayOffset;
    const duration = segmentMinutes(segment.up, segment.down);
    if (start < previousEnd && previousEnd >= 18 * 60 && clockMinutes(segment.up) < 6 * 60 && dayOffset === 0) {
      start += 1440;
      dayOffset = 1440;
    }
    if (duration < 1 || duration > 360 || start < previousEnd) {
      context.addIssue({ code: "custom", message: "Check the performance timing rows. They must be in order, with each segment lasting 1–360 minutes." });
      return;
    }
    previousEnd = start + duration;
  }
});

export type ProductionReportDetails = z.infer<typeof productionReportFields>;

function segmentMinutes(up: string, down: string) {
  return (clockMinutes(down) - clockMinutes(up) + 1440) % 1440;
}

export function performanceTimingTotals(timings: Array<z.infer<typeof timing>>) {
  let running = 0;
  let intermission = 0;
  for (const timing of timings) {
    const minutes = segmentMinutes(timing.up, timing.down);
    if (timing.kind === "act") running += minutes;
    else intermission += minutes;
  }
  return { running, intermission, total: running + intermission };
}
