import type { createClient } from "@/utils/supabase/server";

export interface StudentChoice {
  id: string;
  name: string;
  student_id: string;
  organizationName: string | null;
}

export interface DeliveryChoices {
  students: StudentChoice[];
  organizations: { id: string; name: string }[];
}

// 配信画面で選べる生徒と団体。教師は自分の団体の生徒だけ(団体は選ばない)。管理者は全団体の生徒と全団体。
export async function loadDeliveryChoices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  isAdmin: boolean,
  callerOrgId: string | null,
): Promise<DeliveryChoices> {
  if (!isAdmin && !callerOrgId) return { students: [], organizations: [] };

  let studentQuery = supabase
    .from('profiles')
    .select('id, name, student_id, organizations:organization_id (name)')
    .eq('role', 'student')
    .eq('status', 'active')
    .order('name');
  if (!isAdmin) studentQuery = studentQuery.eq('organization_id', callerOrgId);

  const [{ data: students }, { data: organizations }] = await Promise.all([
    studentQuery,
    isAdmin
      ? supabase.from('organizations').select('id, name').order('name')
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  return {
    students: (students || []).map(s => ({
      id: s.id,
      name: s.name,
      student_id: s.student_id,
      organizationName: (s.organizations as unknown as { name: string } | null)?.name ?? null,
    })),
    organizations: organizations || [],
  };
}
