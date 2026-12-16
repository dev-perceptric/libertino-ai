import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

export const getSupabase = (): SupabaseClient => {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set');
  client = createClient(url, anonKey, {
    auth: { storageKey: 'libertino.auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
};

export const sendLoginLink = async (email: string): Promise<{ error: string | null }> => {
  const { error } = await getSupabase().auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin } });
  return { error: error ? error.message : null };
};
