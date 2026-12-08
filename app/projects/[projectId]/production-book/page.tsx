import { ProductionBookWorkspace, type BookWorkspaceQuery } from "./workspace";

export const dynamic = "force-dynamic";

export default async function ProductionBookPage({params,searchParams}: {
  params:Promise<{projectId:string}>;searchParams:Promise<BookWorkspaceQuery>;
}) {
  return <ProductionBookWorkspace projectId={(await params).projectId} query={await searchParams}/>;
}
