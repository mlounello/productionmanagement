import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import type { BookAddress } from "@/lib/production-book-address";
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
  return <div className="page public-form-page">
    <section className="panel">
      <p className="eyebrow">Private access</p>
      <h1>Open your Production Book</h1>
      {user && query.access!=="review" && <form action={openMyProductionBook.bind(null,address)}>
        <button>Open my Production Book</button>
      </form>}
      {query.access==="review" && <p role="alert">This account couldn’t open the Book for this group. Try the email address you used to accept your role.</p>}
      {query.access==="requested" ? <p role="status">If this address matches an accepted role with access, look for a private Production Book link in your inbox.</p>
        : <form action={emailMyProductionBook.bind(null,address)} className="stacked-form">
          <p>Use the email address you used to accept your role.</p>
          <label className="field"><span>Email address</span><input name="email" type="email" required autoComplete="email" maxLength={254}/></label>
          {query.access==="email" && <p role="alert">Enter a valid email address.</p>}
          <button className={user ? "secondary" : undefined}>Email my private link</button>
        </form>}
    </section>
  </div>;
}
