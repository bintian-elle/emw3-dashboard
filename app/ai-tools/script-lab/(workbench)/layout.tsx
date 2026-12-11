import type { ReactNode } from "react";
import { cookies, headers } from "next/headers";
import { ScriptLabShell } from "@/app/ai-tools/script-lab/workbench";
import { AccountBreadcrumb } from "@/components/application/dashboard/account-breadcrumb";
import { DashboardTopBar } from "@/components/application/dashboard/dashboard-top-bar";
import { SiteLanguageProvider } from "@/components/application/dashboard/site-language-provider";
import { currentSiteUser } from "@/lib/current-site-user";
import { isLocalScriptLabHost, scriptLabLanguageCookie } from "@/lib/script-lab-host";

const workbenchPath = "/ai-tools/script-lab";

export default async function WorkbenchLayout({ children }: { children: ReactNode }) {
  const shell = <ScriptLabShell publicView={false}>{children}</ScriptLabShell>;
  if (!isLocalScriptLabHost((await headers()).get("host") ?? "") || await currentSiteUser()) return shell;

  const language = (await cookies()).get(scriptLabLanguageCookie)?.value === "en" ? "en" : "zh";
  return <SiteLanguageProvider initialLanguage={language} persistence="script-lab" cookiePath={workbenchPath}>
    <DashboardTopBar account={null} signInHref={`/access?returnTo=${encodeURIComponent(workbenchPath)}`}>
      <AccountBreadcrumb />
    </DashboardTopBar>
    {shell}
  </SiteLanguageProvider>;
}
