import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { attendanceStatusLabels, reportAttendanceSnapshot } from "@/lib/production-attendance";
import { productionBookPdf, type BookPdfSection } from "@/lib/production-book-pdf";
import { performanceTimingTotals, productionReportFields, reportFollowUps } from "@/lib/production-report-fields";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: {params:Promise<{projectId:string;reportId:string}>}) {
  const {projectId,reportId} = await params;
  const notFound = () => new Response("Not found",{status:404,headers:{"Cache-Control":"private, no-store"}});
  if (!z.string().uuid().safeParse(projectId).success || !z.string().uuid().safeParse(reportId).success || !await getCurrentUser()) return notFound();
  const db = await createSupabaseServerClient();
  const [canExport, result] = await Promise.all([
    db.rpc("has_production_book_permission",{target_project_id:projectId,requested:"export_restricted"}),
    db.from("production_reports").select("report_type,report_date,status,revision,report_details,general_notes,department_notes,material,published_at,calendar_item_id,attendance,follow_up_items,scheduled_start,actual_start,actual_end,projects(title,production_timezone)")
      .eq("project_id",projectId).eq("id",reportId).maybeSingle(),
  ]);
  if (!canExport.data || !result.data) return notFound();
  const data = result.data;
  const project = data.projects as unknown as {title:string;production_timezone:string} | null;
  if (!project) return notFound();
  const type = data.report_type === "performance" ? "Performance report" : "Rehearsal report";
  const parsed = productionReportFields.safeParse(data.report_details);
  const report = parsed.success ? parsed.data : null;
  const sections: BookPdfSection[] = [];
  const timestamp = new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:project.production_timezone});
  const actualTimes = [["Scheduled start",data.scheduled_start],["Actual start",data.actual_start],["Actual end",data.actual_end]];
  sections.push({heading:"Schedule",lines:actualTimes.flatMap(([label,value])=>value ? [`${label} | ${timestamp.format(new Date(value))}`] : [])});
  if (report?.type === "rehearsal") {
    sections.push({heading:"Planned and actual",lines:[report.planned,report.actual,data.material].filter(Boolean)});
    sections.push({heading:"Attendance",lines:[report.present,report.exceptions].filter(Boolean)});
    const attendance = reportAttendanceSnapshot.safeParse(data.attendance);
    if (attendance.success && attendance.data.eventId === data.calendar_item_id) {
      sections.push({heading:"Recorded sign-in",lines:attendance.data.entries.map(person =>
        `${person.name} | ${attendanceStatusLabels[person.status]}`)});
    }
  } else if (report?.type === "performance") {
    const timing = performanceTimingTotals(report.timings);
    sections.push({heading:"Performance timing",lines:[
      ...report.timings.map(row=>`${row.label}: ${row.up} - ${row.down}`),
      ...(report.timings.length ? [`Playing ${timing.running} min | Intermission ${timing.intermission} min | Logged total ${timing.total} min`] : []),
    ]});
    sections.push({heading:"Performance notes",lines:[
      report.houseCount === undefined ? "" : `House count: ${report.houseCount}${report.houseCapacity ? ` / ${report.houseCapacity}` : ""}`,
      report.substitutions, report.technicalExceptions, report.houseNotes,
    ].filter(Boolean)});
  } else if (data.material) {
    sections.push({heading:"Material",lines:[data.material]});
  }
  if (data.general_notes) sections.push({heading:"General notes",lines:[data.general_notes]});
  for (const [department, note] of Object.entries(data.department_notes ?? {})) {
    if (typeof note === "string" && note) sections.push({heading:department,lines:[note]});
  }
  if (report?.handoff) sections.push({heading:"Next call or handoff",lines:[report.handoff]});
  const followUps = reportFollowUps.safeParse(data.follow_up_items);
  if (followUps.success) sections.push({heading:"Follow-up tasks",lines:followUps.data.map(task=>
    `${task.text} | ${task.status==="complete" ? "Complete" : "Open"}${task.due_on ? ` | Due ${task.due_on}` : ""}`)});
  const bytes = await productionBookPdf(project.title,
    `${type}${report?.number ? ` #${report.number}` : ""} | ${data.report_date} | Revision ${data.revision} | Staff only | ${data.status}`,sections.filter(section=>section.lines.length));
  return new Response(new Uint8Array(bytes).buffer,{headers:{
    "Content-Type":"application/pdf","Content-Disposition":`attachment; filename="${data.report_type}-report.pdf"`,
    "Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow",
  }});
}
