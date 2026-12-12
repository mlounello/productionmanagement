import { z } from "zod";

// "conflict" needs migration 202612120300; until it is applied the database refuses to store it.
export const attendanceStatusLabels = {
  present: "Present",
  late: "Late",
  excused: "Excused absence",
  absent: "Unexcused absence",
  conflict: "Conflict",
  released_early: "Released early",
} as const;

const entry = z.object({
  name: z.string().trim().min(1),
  status: z.enum(["present", "late", "excused", "absent", "conflict", "released_early"]),
});

export const reportAttendanceSnapshot = z.object({
  eventId: z.string().uuid(),
  capturedAt: z.string().datetime({ offset: true }),
  entries: z.array(entry).min(1).max(500),
});

export function captureReportAttendance(
  eventId: string,
  capturedAt: string,
  marks: { name?: string; status: string }[],
) {
  return reportAttendanceSnapshot.safeParse({
    eventId,
    capturedAt,
    entries: marks.filter(mark => mark.status !== "unmarked").sort((first, second) =>
      (first.name ?? "").localeCompare(second.name ?? "")),
  });
}
