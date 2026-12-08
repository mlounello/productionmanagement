import type { Metadata } from "next";
import { ParticipantBookView } from "../book-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {robots:{index:false,follow:false},referrer:"no-referrer"};

export default async function ParticipantBookPage({params,searchParams}:{
  params:Promise<{token:string;section:string}>;searchParams:Promise<{ack?:string}>;
}) {
  const {token,section} = await params;
  return <ParticipantBookView token={token} view={section} ack={(await searchParams).ack}/>;
}
