import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveEffectiveRules, resolveEffectivePinnedTheme, type OrgRuleMap, type RuleMap, type RuleKey, type ThemeValue } from './rules';

// 団体のルールと生徒ごとの上書きを読み、実際に効く制限を返す。
// 機能の制限(質問・受験・テーマ・ゲーミフィケーション)の判定に使うので、取得に失敗したときに
// 「制限なし」として続けず例外にする(fail-closed)。以前は error を見ずに {} として扱っていた。
export async function loadRuleInputs(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ orgRules: OrgRuleMap; overrides: RuleMap | null }> {
  const { data, error } = await supabase
    .from('profiles')
    .select('organization_id, rule_overrides, organizations:organization_id (rules)')
    .eq('id', userId)
    .single();
  if (error || !data) throw new Error(`利用の設定を読み込めませんでした: ${error?.message ?? 'プロフィールが見つかりません'}`);
  if (data.organization_id && !data.organizations) {
    throw new Error('利用の設定を読み込めませんでした: 団体が見つかりません');
  }
  const orgRules = ((data.organizations as unknown as { rules: OrgRuleMap | null } | null)?.rules) || {};
  return { orgRules, overrides: (data.rule_overrides as RuleMap | null) ?? null };
}

export async function loadEffectiveRules(supabase: SupabaseClient, userId: string): Promise<Record<RuleKey, boolean>> {
  const { orgRules, overrides } = await loadRuleInputs(supabase, userId);
  return resolveEffectiveRules(orgRules, overrides);
}

export async function loadEffectivePinnedTheme(supabase: SupabaseClient, userId: string): Promise<ThemeValue | null> {
  const { orgRules, overrides } = await loadRuleInputs(supabase, userId);
  return resolveEffectivePinnedTheme(orgRules, overrides);
}
