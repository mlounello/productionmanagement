// Dependency-free so it can be unit-tested directly.

export const legacyModules = ["overview","directory","resources","schedule","announcements","call-sheets"] as const;
export const moduleModes = ["prodmind","external","both","off"] as const;
export type ModuleMode = typeof moduleModes[number];

export const moduleModeLabels: Record<ModuleMode, {label:string; help:string}> = {
  prodmind: {label:"Use Prodmind", help:"People see what you create here."},
  external: {label:"Use outside links", help:"People see only the links you add for this section, such as a Google Drive folder."},
  both: {label:"Use both", help:"People see what you create here, plus your links for this section."},
  off: {label:"Do not use", help:"Hidden from everyone. Nothing is deleted, and you can turn it back on."},
};

export const isModuleMode = (value: unknown): value is ModuleMode => moduleModes.includes(value as ModuleMode);

/**
 * Resolve each module's mode. Rules (see SLICE-B-PROPOSALS.md, B1):
 * - A legacy module missing from the old `participant_modules` list is always "off"; the old list wins so
 *   the previous app version can never be locked out of its own setting.
 * - Otherwise use the stored mode, defaulting to "prodmind" when no row exists.
 * - `stored === null` means the new table does not exist yet: every enabled module is "prodmind".
 */
export function effectiveModuleModes(
  participantModules: readonly string[] | null | undefined,
  stored: readonly {module:string; mode:string}[] | null,
): Record<string, ModuleMode> {
  const enabled = new Set(participantModules ?? legacyModules);
  const rows = new Map((stored ?? []).map(row => [row.module, row.mode]));
  const result: Record<string, ModuleMode> = {};
  for (const name of legacyModules) {
    const mode = rows.get(name);
    result[name] = !enabled.has(name) ? "off" : isModuleMode(mode) && mode !== "off" ? mode : "prodmind";
  }
  return result;
}

/** Which sections should native content (events, announcements, sheets) be shown for? */
export const showsNativeContent = (mode: ModuleMode | undefined) => mode !== "external" && mode !== "off";
/** Should this module's outside links be listed inside the module? */
export const showsModuleLinks = (mode: ModuleMode | undefined) => mode === "external" || mode === "both";
