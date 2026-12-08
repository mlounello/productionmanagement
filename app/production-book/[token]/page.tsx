import type { Metadata } from "next";
import { ParticipantBookView } from "./book-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {robots:{index:false,follow:false},referrer:"no-referrer"};

export default async function ParticipantBookPage({params}:{params:Promise<{token:string}>}) {
  return <ParticipantBookView token={(await params).token}/>;
}
