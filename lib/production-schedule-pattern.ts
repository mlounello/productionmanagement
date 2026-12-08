import { z } from "zod";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const groupCallKinds = ["production","role_group","department"] as const;

export const productionSchedulePattern = z.object({
  title:z.string().trim().min(1).max(120),
  event_type:z.string().trim().min(1).max(80),
  start:clock,
  end:clock,
  end_days:z.number().int().min(0).max(14),
  repeat:z.enum(["once","daily","weekly"]),
  calls:z.array(z.object({
    kind:z.enum(groupCallKinds),target:z.string().trim().max(120),
    offset_minutes:z.number().int().min(-1440).max(1440),
  }).refine(call=>call.kind === "production" || call.target.length > 0)).max(8),
}).refine(pattern=>pattern.end_days>0 || pattern.end>pattern.start,{
  path:["end"],message:"End time must follow start time. Set end days for an overnight event.",
});

export function formatGroupCallOffset(minutes: number) {
  if (minutes === 0) return "At the event start";
  const duration = Math.abs(minutes);
  return `${duration} min ${minutes < 0 ? "before" : "after"} the event start`;
}
