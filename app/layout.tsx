import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { AppSidebarNav } from "@/components/app-sidebar-nav";
import { SamePageScrollRestoration } from "@/components/same-page-scroll-restoration";
import "./globals.css";

export const metadata: Metadata = {
  title: "ProdMind | Production Management",
  description: "Siena production operations platform"
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();
  let hasInternalAccess = false;
  let hasAuditionAccess = false;
  if (user) {
    const supabase = await createSupabaseServerClient();
    const [{ data: role }, { data: auditionAccess }] = await Promise.all([
      supabase.rpc("get_user_role"),
      supabase.from("audition_reviewer_permissions").select("id").eq("user_id", user.id).eq("active", true).limit(1).maybeSingle(),
    ]);
    hasInternalAccess = Boolean(role && role !== "none");
    hasAuditionAccess = Boolean(auditionAccess);
  }

  return (
    <html lang="en">
      <body>
        <Suspense fallback={null}><SamePageScrollRestoration /></Suspense>
        <div className={hasInternalAccess ? "app-shell" : "public-shell"}>
          {hasInternalAccess ? (
            <aside className="app-sidebar">
              <Link className="sidebar-brand" href="/dashboard" aria-label="ProdMind dashboard">
                <Image
                  src="/brand/prodmind-horizontal.png"
                  alt="ProdMind — Optimize Your Production"
                  width={2200}
                  height={654}
                  priority
                />
              </Link>
              <AppSidebarNav />
            </aside>
          ) : null}
          <div className="app-content">
            <header className="site-header">
              {!hasInternalAccess ? (
                <Link className="brand" href={hasAuditionAccess ? "/audition-workspaces" : user ? "/my-profile" : "/"} aria-label="ProdMind home">
                  <Image
                    src="/brand/prodmind-horizontal.png"
                    alt="ProdMind — Optimize Your Production"
                    width={2200}
                    height={654}
                    priority
                  />
                </Link>
              ) : <span className="site-context">Siena Production Operations</span>}
              <nav aria-label="Account navigation">
                {hasAuditionAccess ? <Link href="/audition-workspaces">My audition workspaces</Link> : null}
                {user ? <Link href="/my-profile">My Profile</Link> : null}
                {user ? (
                  <form action="/logout" className="nav-signout-form" method="post"><button className="nav-signout-button" type="submit">Sign out</button></form>
                ) : (
                  <><Link href="/profile-access">Update Profile</Link><Link href="/login">Staff Sign In</Link></>
                )}
              </nav>
            </header>
            <main>{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
