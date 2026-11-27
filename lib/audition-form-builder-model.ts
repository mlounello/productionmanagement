import type { AuditionFieldInput } from "./auditions";

type Field = AuditionFieldInput & { id?: string };

export function moveAuditionBuilderItem<T>(items: T[], index: number, direction: -1 | 1, matches: (item: T) => boolean = () => true): T[] {
  if (index < 0 || index >= items.length) return items;
  for (let target = index + direction; target >= 0 && target < items.length; target += direction) {
    if (!matches(items[target])) continue;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  }
  return items;
}

export type AuditionEditorField = Field & {
  editorId: string;
  choicesText: string;
};

const packetSectionLabels: Record<string, string> = {
  access: "Accessibility", booking: "Audition booking", callbacks: "Callbacks",
  comments: "Comments", conflicts: "Conflicts", contact: "Contact", custom: "General questions",
  experience: "Experience", headshot: "Headshot", identity: "Personal details",
  intimacy: "Intimacy and consent", movement: "Dance and movement", music: "Music",
  production_interests: "Production interests", resume: "Résumé", roles: "Role interests",
  schedule: "Schedule", skills: "Skills", source: "How applicants heard about us", standard: "Standard questions"
};

export function directorPacketSectionLabel(value: string) {
  return Object.hasOwn(packetSectionLabels, value)
    ? packetSectionLabels[value]
    : value.replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());
}

export function directorPacketSections(existingGroups: string[]) {
  return [...new Set([...Object.keys(packetSectionLabels), ...existingGroups.filter(Boolean)])]
    .map((value) => ({
      value,
      label: directorPacketSectionLabel(value)
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
}

export function customDirectorPacketSection(name: string) {
  const value = normalizeAuditionEditorKey(name.normalize("NFKD").replace(/\p{M}/gu, ""));
  // This is a separate export control, not a question category.
  return value === "reviewer_notes" ? "" : value;
}

export function normalizeAuditionEditorKey(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 80).replace(/^_|_$/g, "");
}

export function auditionEditorField(field: Field, editorId: string): AuditionEditorField {
  return {
    ...field,
    editorId,
    choicesText: field.options.join("\n")
  };
}

export function serializeAuditionEditorFields(fields: AuditionEditorField[]): Field[] {
  return fields.map(({ editorId: _editorId, choicesText, ...field }, index) => ({
    ...field,
    options: choicesText === field.options.join("\n") ? field.options : choicesText.split("\n").map((choice) => choice.trim()).filter(Boolean),
    sort_order: (index + 1) * 10
  }));
}
