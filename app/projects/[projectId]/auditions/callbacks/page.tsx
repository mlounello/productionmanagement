import { DirectorCallbackPanel } from "@/components/director-callback-panel";

export const dynamic = "force-dynamic";

export default async function CallbacksPage({params}:{params:Promise<{projectId:string}>}){
  const {projectId}=await params;
  return <DirectorCallbackPanel projectId={projectId} standalone/>;
}
