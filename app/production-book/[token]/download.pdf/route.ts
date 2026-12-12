import { loadProductionBookAccess } from "@/lib/production-book-access";
import { showsNativeContent } from "@/lib/production-book-modules";
import { productionBookPdf, type BookPdfSection } from "@/lib/production-book-pdf";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: {params:Promise<{token:string}>}) {
  const { token } = await params;
  const book = await loadProductionBookAccess(token);
  if (!book || book.link.scope_type === "calendar") return new Response("Not found",{status:404});
  const { project, settings, sections, calls, directory, resources, moduleModes } = book;
  // "Use outside links" / "Do not use" hide the native version everywhere, not only on the page.
  const events = showsNativeContent(moduleModes.schedule) ? book.events : [];
  const callSheets = showsNativeContent(moduleModes["call-sheets"]) ? book.callSheets : [];
  const announcements = showsNativeContent(moduleModes.announcements) ? book.announcements : [];
  const selector = new URL(request.url).searchParams.get("sheet");
  const sheet = selector ? callSheets.find(item => item.id === selector) : null;
  if (selector && !sheet) return new Response("Not found",{status:404});
  const formatter = new Intl.DateTimeFormat("en-US",{timeZone:project.production_timezone,dateStyle:"medium",timeStyle:"short"});
  const time = (value: string) => formatter.format(new Date(value));
  const content: BookPdfSection[] = [];
  if (sheet) {
    content.push({heading:sheet.title,lines:[sheet.notes, ...(sheet.schedule_snapshot ?? []).flatMap(event=>[
      `${time(event.starts_at)} | ${event.title} | ${event.location || "Location TBD"}`,
      event.objectives,event.material,
      ...event.calls.map(call=>`  Report ${time(call.call_at)}${call.release_at ? ` | Release ${time(call.release_at)}` : ""}`),
    ])].filter(Boolean)});
    if (sheet.announcements.length) content.push({heading:"Updates",lines:sheet.announcements.map(item=>`${item.title} | ${item.body}`)});
    if (sheet.resources.length) content.push({heading:"Resources",lines:sheet.resources.map(item=>`${item.name} | ${item.url}`)});
    if (sections.has("overview") && settings?.contact_email) content.push({heading:"Production contact",lines:[settings.contact_email]});
  } else {
    if (sections.has("overview")) content.push({heading:"Overview",lines:[project.venue,settings?.overview,settings?.venue_details,settings?.contact_email].filter(Boolean) as string[]});
    if (sections.has("schedule") && showsNativeContent(moduleModes.schedule)) content.push({heading:"Schedule",lines:events.flatMap(detail=>{
      const event = detail.calendar_items as unknown as { id:string; title:string; starts_at:string|null; location:string; status:string } | null;
      if (!event?.starts_at) return [];
      return [`${time(event.starts_at)} | ${event.title} | ${event.location || "Location TBD"}${detail.publication_status === "canceled" || event.status === "cancelled" ? " | CANCELED" : ""}`,
        detail.rehearsal_objectives, detail.material, ...calls.filter(call=>call.calendar_item_id===event.id).map(call=>`  Report ${time(call.call_at)}`)].filter(Boolean);
    })});
    if (sections.has("directory")) content.push({heading:"Company contact sheet",
      lines:directory.map(person=>[person.group.replaceAll("_"," "),person.name,person.roles.join(", "),person.email].filter(Boolean).join(" | "))});
    if (announcements.length) content.push({heading:"Announcements",lines:announcements.map(item=>`${item.title}: ${item.body}`)});
    if (resources.length) content.push({heading:"Resources",lines:resources.map(item=>`${item.name} | ${item.url}`)});
  }
  const stamp = sheet ? `Call sheet for ${sheet.sheet_date}, revision ${sheet.revision}${sheet.published_at ? ` | Published ${time(sheet.published_at)}` : ""}`
    : `Production Book | ${time(new Date().toISOString())} | ${project.production_timezone}`;
  const bytes = await productionBookPdf(project.title,stamp,content);
  return new Response(new Uint8Array(bytes).buffer,{headers:{
    "Content-Type":"application/pdf", "Content-Disposition":`attachment; filename="${selector ? "call-sheet" : "production-book"}.pdf"`,
    "Cache-Control":"private, no-store", "Referrer-Policy":"no-referrer", "X-Robots-Tag":"noindex, nofollow",
  }});
}
