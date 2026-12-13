'use server'

import { requireAdmin } from "@/lib/auth/staff";
import { renderTypstToSvg } from "@/lib/typst";

const verifyAdmin = requireAdmin;

export async function renderPlaygroundSource(source: string): Promise<{ ok: true; svg: string } | { ok: false; error: string }> {
  await verifyAdmin();

  if (!source || !source.trim()) {
    return { ok: false, error: 'ソースが空です' };
  }

  return renderTypstToSvg(source);
}
