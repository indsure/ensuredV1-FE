import { createClient } from '@supabase/supabase-js'
import { isPlaygroundMode } from './playground/mode'
import { getPlayground } from './playground/registry'

// Supabase configuration - Updated 2026-04-27
const PROD_SUPABASE_URL = 'https://khxbabotbvnyjwvqtumt.supabase.co'
const PROD_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtoeGJhYm90YnZueWp3dnF0dW10Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMyMDc1OTIsImV4cCI6MjA4ODc4MzU5Mn0.H7mVu4EUWLTzzUN4DhA_xWk2bi4LR8vFFN2NT1jIs08'

// Local dev database (scripts/dev-db). Only a Vite DEV server can switch, and
// only to a loopback address. In a production build `import.meta.env.DEV` is the
// constant false, so this branch is removed and the URL above is the only one,
// whatever VITE_DEV_SUPABASE_URL a host happens to set.
function devOverride(): { url: string; key: string } | null {
  if (!import.meta.env.DEV) return null
  const url = import.meta.env.VITE_DEV_SUPABASE_URL as string | undefined
  const key = import.meta.env.VITE_DEV_SUPABASE_ANON_KEY as string | undefined
  if (!url) return null
  const host = new URL(url).hostname
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`VITE_DEV_SUPABASE_URL must be a local address, got ${host}`)
  }
  if (!key) throw new Error('VITE_DEV_SUPABASE_URL is set but VITE_DEV_SUPABASE_ANON_KEY is missing')
  return { url, key }
}

const dev = devOverride()
const SUPABASE_URL = dev ? dev.url : PROD_SUPABASE_URL
const SUPABASE_ANON_KEY = dev ? dev.key : PROD_SUPABASE_ANON_KEY

const realClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)

// In playground (demo) mode the whole portal runs offline against an in-memory
// mock — see ./playground. We expose ONE `supabase` symbol that every page
// already imports and transparently route it to the mock when the flag is set,
// so no page, link or query has to change. Real mode is untouched.
// The mock is a separate chunk, loaded by ./playground/registry.
export const supabase = new Proxy(realClient, {
  get(target, prop, receiver) {
    const playground = getPlayground()
    if (playground && isPlaygroundMode()) {
      const mock = playground.getMockClient()
      const mv = mock[prop as keyof typeof mock]
      if (mv !== undefined) return typeof mv === 'function' ? mv.bind(mock) : mv
    }
    const rv = Reflect.get(target, prop, receiver)
    return typeof rv === 'function' ? rv.bind(target) : rv
  },
}) as typeof realClient

export type Database = {
    agents: {
        id: string; full_name: string; email: string; phone: string;
        city: string; experience_years: number; invite_code: string;
        is_admin: boolean; created_at: string;
    }
    clients: {
        id: string; agent_id: string; name: string; insurer: string;
        sum_insured: number; expiry_date: string; pdf_url: string;
        score: number; flaws: any[]; report_data: any;
        status: 'pending' | 'processing' | 'done' | 'error';
        error_message: string; created_at: string;
    }
}
