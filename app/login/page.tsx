import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { hasSupabaseEnv, SITE_URL } from "@/lib/config";
import { getCurrentUser } from "@/lib/auth";
import { GoogleLoginButton } from "@/app/login/google-login-button";
import Image from "next/image";
import Link from "next/link";
import { signInDestination } from "@/lib/auth-callback-routing";
import {
  allowProductionMagicLinkRequest,
  sendAuthorizedProductionMagicLink,
} from "@/lib/branded-magic-link";

export const dynamic = "force-dynamic";

function safeMagicLinkError(error: unknown) {
  if (error instanceof Error) {
    return { name: error.name.slice(0, 80), message: error.message.slice(0, 160) };
  }
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    return {
      name: typeof value.name === "string" ? value.name.slice(0, 80) : "provider_error",
      code: typeof value.code === "string" ? value.code.slice(0, 80) : undefined,
      status: typeof value.status === "number" ? value.status : undefined,
      message: typeof value.message === "string" ? value.message.slice(0, 160) : "unknown",
    };
  }
  return { name: "unknown", message: "unknown" };
}

async function signIn(formData: FormData) {
  "use server";

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const next = signInDestination(String(formData.get("next") ?? ""));
  const login = `/login?next=${encodeURIComponent(next)}`;
  if (!email) {
    redirect(`${login}&error=Email%20is%20required`);
  }

  const requestHeaders = await headers();
  const clientAddress = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

  if (allowProductionMagicLinkRequest(email, clientAddress)) {
    try {
      const callback = new URL("/auth/callback", SITE_URL);
      if (next !== "/projects") callback.searchParams.set("next", next);
      await sendAuthorizedProductionMagicLink(email, callback.toString());
    } catch (error) {
      console.error("[production-magic-link] Request could not be completed.", safeMagicLinkError(error));
    }
  }

  redirect(`${login}&sent=true`);
}

export default async function LoginPage({
  searchParams
}: {
  searchParams?: Promise<{ error?: string; sent?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = signInDestination(params?.next);

  if (await getCurrentUser()) {
    redirect(next);
  }

  return (
    <div className="page">
      <section className="panel" style={{ maxWidth: 520 }}>
        <Image
          className="login-brand"
          src="/brand/prodmind-square.png"
          alt="ProdMind — Optimize Your Production"
          width={1400}
          height={1119}
          priority
        />
        <p className="eyebrow">Siena Production Operations</p>
        <h1>Sign in</h1>
        <p className="muted">Sign in with the email address production management used to invite you. If you received a private workspace invitation, open it first to activate your access.</p>
        {!hasSupabaseEnv() ? (
          <div className="panel setup-warning">
            Supabase env vars are not configured yet. Add `.env.local` before signing in.
          </div>
        ) : null}
        {params?.error ? <p className="setup-warning">{params.error}</p> : null}
        {params?.sent ? <p>If this email has active Production Management access, a sign-in link is on its way.</p> : null}
        <GoogleLoginButton next={next} />
        <form action={signIn} className="form-grid">
          <input type="hidden" name="next" value={next} />
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <button type="submit">Send magic link</button>
        </form>
        <p className="muted">Only updating your contributor profile? <Link href="/profile-access">Request a secure profile link using the email address on your profile</Link>.</p>
      </section>
    </div>
  );
}
