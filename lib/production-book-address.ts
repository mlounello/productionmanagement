const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type BookAddress = { year: string; show: string; group: string };

export function productionBookAudiencePath({year, show, group}: BookAddress) {
  if (!/^[1-9][0-9]{3}$/.test(year) || show.length>105 || group.length>80 ||
    !slugPattern.test(show) || !slugPattern.test(group)) return null;
  return `/${year}/${show}/production-book/${group}`;
}

export function canOpenBookAudience(
  audience: {slug:string; active:boolean; role_groups:string[]; departments:string[]},
  roles: {role_group:string;department:string}[],
  explicitlyGranted: boolean,
) {
  return audience.active && roles.length>0 && (
    audience.slug==="general" || explicitlyGranted ||
    roles.some(role=>audience.role_groups.includes(role.role_group) || audience.departments.includes(role.department))
  );
}
