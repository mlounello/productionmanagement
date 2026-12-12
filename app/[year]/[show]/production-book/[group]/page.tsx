import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { deviceCookieName, readDeviceValue } from "@/lib/production-book-device";
import { profileIntakeHmacSecret } from "@/lib/profile-intake-secret";
import { productionBookAudiencePath, type BookAddress } from "@/lib/production-book-address";
import { loadBookAudienceAddress } from "@/lib/production-book-audience-entry";
import { emailMyProductionBook, openMyProductionBook } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {title:"Production Book access",robots:{index:false,follow:false},referrer:"no-referrer"};

export default async function ProductionBookAudienceEntry({params,searchParams}: {
  params:Promise<BookAddress>;searchParams:Promise<{access?:string}>;
}) {
  const address = await params;
  const [target,user,query] = await Promise.all([loadBookAudienceAddress(address),getCurrentUser(),searchParams]);
  if (!target) notFound();
  // A remembered device goes straight to its Book (the open route re-checks the roster and falls back here).
  let rememberedPath: string | null = null;
  if (!query.access) {
    try {
      const remembered = readDeviceValue((await cookies()).get(deviceCookieName(target.project.id))?.value, target.project.id, profileIntakeHmacSecret(process.env));
      if (remembered) rememberedPath = productionBookAudiencePath(address);
    } catch { rememberedPath = null; }
  }
  if (rememberedPath) redirect(`${rememberedPath}/open`);
  // Staff who run this Book can preview it as this group instead of hitting an "accepted role" wall.
  const canManage = user ? Boolean((await (await createSupabaseServerClient()).rpc("has_production_book_permission",
    {target_project_id:target.project.id,requested:"manage_book"})).data) : false;
  return <div className="page public-form-page">
    <section className="panel">
      <p className="eyebrow">Private access</p>
      <h1>Open your Production Book</h1>
      {canManage && <div className="callout-panel" role="note">
        <div><strong>You manage this Production Book</strong>
          <p className="muted">You don’t need to be in this group. Preview it exactly as the group sees it — read-only, nothing is sent.</p></div>
        <a className="button" href={`/projects/${target.project.id}/production-book/preview?as=audience:${target.audience.id}`}>Preview as this group</a>
      </div>}
      {user && query.access!=="review" && <form action={openMyProductionBook.bind(null,address)}>
        <button>Open my Production Book</button>
      </form>}
      {query.access==="device" && <p role="alert">This device is signed in, but it isn’t on this group’s list. Open the group address your stage manager gave you, or enter your email below.</p>}
      {query.access==="review" && <p role="alert">{canManage
        ? "This account isn’t on this group’s list, so there is no personal Book to open. Use the preview above to see what the group sees."
        : "This account couldn’t open the Book for this group. Try the email address you used to accept your role."}</p>}
      {query.access==="requested" ? <p role="status">If this address matches an accepted role with access, look for a private Production Book link in your inbox.</p>
        : <form action={emailMyProductionBook.bind(null,address)} className="stacked-form">
          <p>Use the email address you used to accept your role. After you open your link, this device remembers you, so you won’t be asked again.</p>
          <label className="field"><span>Email address</span><input name="email" type="email" required autoComplete="email" maxLength={254}/></label>
          {query.access==="email" && <p role="alert">Enter your email address and we’ll send your private link.</p>}
          <button className={user ? "secondary" : undefined}>Email my private link</button>
        </form>}
    </section>
  </div>;
}
