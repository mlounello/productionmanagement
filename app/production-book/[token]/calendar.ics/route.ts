import { showsNativeContent } from "@/lib/production-book-modules";
import { NextResponse } from "next/server";
import { buildProductionBookIcs } from "@/lib/production-book";
import { loadProductionBookAccess } from "@/lib/production-book-access";

export const dynamic = "force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{token:string}>}){
  const {token}=await params;
  const data=await loadProductionBookAccess(token);
  if(!data?.sections.has("schedule")) return new NextResponse("Not found",{status:404});
  const single = new URL(request.url).searchParams.get("event");
  const calls=new Map(data.calls.map(call=>[call.calendar_item_id,call]));
  const visible=(showsNativeContent(data.moduleModes.schedule) ? data.events : []).flatMap(detail=>{
    const event=detail.calendar_items as unknown as {id:string;title:string;starts_at:string|null;ends_at:string|null;location:string;status:string;updated_at:string}|null;
    if(!event?.starts_at || (single && single !== event.id))return [];
    const call=data.link.person_id ? calls.get(event.id) : undefined;
    if(data.link.person_id && !call)return [];
    return [{
      id:event.id,title:event.title,starts_at:call?.call_at ?? event.starts_at,ends_at:call?.release_at ?? event.ends_at,
      location:event.location,description:[detail.rehearsal_objectives,detail.material].filter(Boolean).join("\n"),
      status:detail.publication_status==='canceled'?'cancelled':event.status,
      updated_at:event.updated_at,revision:detail.revision,
    }];
  });
  if(single && !visible.length) return new NextResponse("Not found",{status:404});
  return new NextResponse(buildProductionBookIcs({projectId:data.project.id,title:`${data.project.title}${data.link.person_id?' · My Calls':''}`,events:visible}),{headers:{"Content-Type":"text/calendar; charset=utf-8","Content-Disposition":`inline; filename="${data.project.title.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-calendar.ics"`,"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow"}});
}
