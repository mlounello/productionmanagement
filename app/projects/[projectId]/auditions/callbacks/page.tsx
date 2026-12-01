import { DirectorCallbackPanel } from "@/components/director-callback-panel";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function CallbacksPage({params}:{params:Promise<{projectId:string}>}){
  const {projectId}=await params;
  await requireUser(`/projects/${encodeURIComponent(projectId)}/auditions/callbacks`);
  return <DirectorCallbackPanel projectId={projectId} standalone/>;
}
