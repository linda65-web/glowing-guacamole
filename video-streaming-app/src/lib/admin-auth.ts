import "server-only";

import { notFound, redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function getAdminContext() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    throw new Error(`Could not verify admin account: ${authError.message}`);
  }
  if (!user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    throw new Error(`Could not verify admin role: ${profileError.message}`);
  }
  if (profile?.role !== "admin") return null;

  return { supabase, admin: createSupabaseAdminClient(), user };
}

export async function requireAdminPage() {
  const context = await getAdminContext();
  if (!context) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/account");
    notFound();
  }
  return context;
}
