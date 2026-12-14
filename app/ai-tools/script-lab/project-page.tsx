import { createHash } from "node:crypto";
import { Suspense } from "react";
import { personaWebhookAdmin } from "@/lib/script-lab-persona-webhook";
import { currentSiteUser } from "@/lib/current-site-user";
import type { ScriptLabSection } from "@/lib/script-lab-navigation";
import ScriptLabWorkbench from "./workbench";

type Props = {
  visibility: "public" | "internal";
  section: ScriptLabSection;
  customerProfile?: Promise<{ email: string } | null>;
};

export function ScriptLabProjectPage(props: Props) {
  return <Suspense fallback={<ScriptLabWorkbench section={props.section} publicView={props.visibility === "public"} canManageRules={false} projectLoading />}>
    <LoadedProjectPage {...props} />
  </Suspense>;
}

async function LoadedProjectPage({ visibility, section, customerProfile }: Props) {
  const identity = visibility === "public"
    ? customerProfile
    : section === "generator" || section === "candidates" || section === "persona" || section === "examples" ? currentSiteUser() : undefined;
  const user = await identity;

  const ruleSourceUrl = visibility === "internal"
    ? "https://docs.google.com/spreadsheets/d/1Q5E40sCbMJDxbTKpntynfq9rStXwT3UI-GwjEGoO-lo/edit?gid=1039304094#gid=1039304094"
    : undefined;
  const selectionScope = user?.email
    ? createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex")
    : visibility === "public" ? "public-guest" : "internal-local";
  return <ScriptLabWorkbench key={selectionScope} selectionScope={selectionScope} publicView={visibility === "public"} canManageRules={visibility === "internal" || Boolean(user)} canConfigurePersonaWebhook={user?.email.trim().toLowerCase() === personaWebhookAdmin} section={section} ruleSourceUrl={ruleSourceUrl} />;
}
