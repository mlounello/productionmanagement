import { z } from "zod";

export const attendanceStatusLabels = {
  present: "Present",
  late: "Late",
  excused: "Excused",
  absent: "Absent",
  released_early: "Released early",
} as const;

const entry = z.object({
  name: z.string().trim().min(1),
  status: z.enum(["present", "late", "excused", "absent", "released_early"]),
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
