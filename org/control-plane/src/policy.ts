export interface PolicyMember {
  disabled: boolean;
  monthlyTokenLimit: number | null;
}

export interface PolicyTeam {
  memberEmails: readonly string[];
  models: readonly string[];
  monthlyTokenLimit: number | null;
}

export interface MemberPolicy {
  active: boolean;
  models: string[];
  monthlyTokenLimit: number | null;
}

export function resolvePolicy(
  email: string,
  member: PolicyMember | null,
  teams: readonly PolicyTeam[],
): MemberPolicy | null {
  if (!member) return null;
  const mine = teams.filter((team) => team.memberEmails.includes(email));
  const models = [...new Set(mine.flatMap((team) => team.models))];
  const limits = mine.flatMap((team) => (team.monthlyTokenLimit === null ? [] : [team.monthlyTokenLimit]));
  const teamLimit = limits.length > 0 ? Math.max(...limits) : null;
  return {
    active: !member.disabled,
    models,
    monthlyTokenLimit: member.monthlyTokenLimit ?? teamLimit,
  };
}

export function modelAllowed(models: readonly string[], modelId: string): boolean {
  const id = modelId.toLowerCase();
  return models.some((entry) => {
    const pattern = entry.toLowerCase();
    if (pattern === "*") return true;
    if (pattern.endsWith("/*")) return id.startsWith(pattern.slice(0, -1));
    return id === pattern;
  });
}

export function hasPatterns(models: readonly string[]): boolean {
  return models.some((entry) => entry === "*" || entry.endsWith("/*"));
}

export function exactModels(models: readonly string[]): string[] {
  return models.filter((entry) => entry !== "*" && !entry.endsWith("/*"));
}
