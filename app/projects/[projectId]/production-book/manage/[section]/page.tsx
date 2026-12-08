import { ProductionBookWorkspace, type BookWorkspaceQuery } from "../../workspace";

export const dynamic = "force-dynamic";

export default async function ProductionBookSection({params,searchParams}: {
  params:Promise<{projectId:string;section:string}>;searchParams:Promise<BookWorkspaceQuery>;
}) {
  const {projectId,section} = await params;
  return <ProductionBookWorkspace projectId={projectId} query={await searchParams} view={section}/>;
}
