import type { AuditionFieldInput } from "./auditions";

type Field = AuditionFieldInput & { id?: string };

export type AuditionEditorField = Field & {
  editorId: string;
  choicesText: string;
  fieldKeyText: string;
  packetSectionText: string;
};

export function normalizeAuditionEditorKey(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 80).replace(/^_|_$/g, "");
}

export function auditionEditorField(field: Field, editorId: string): AuditionEditorField {
  return {
    ...field,
    editorId,
    choicesText: field.options.join("\n"),
    fieldKeyText: field.field_key,
    packetSectionText: field.export_group
  };
}

export function serializeAuditionEditorFields(fields: AuditionEditorField[]): Field[] {
  const savedKeys = new Map(fields.map((field) => [
    field.field_key, field.fieldKeyText === field.field_key ? field.field_key : normalizeAuditionEditorKey(field.fieldKeyText)
  ]));
  const savedReference = (key: string | undefined) => key === undefined ? undefined : savedKeys.get(key) ?? key;
  return fields.map(({ editorId: _editorId, choicesText, fieldKeyText: _fieldKeyText, packetSectionText, ...field }, index) => ({
    ...field,
    field_key: savedKeys.get(field.field_key) ?? field.field_key,
    export_group: packetSectionText === field.export_group ? field.export_group : normalizeAuditionEditorKey(packetSectionText),
    conditional_logic: { ...field.conditional_logic, field_key: savedReference(field.conditional_logic?.field_key) },
    settings: { ...field.settings, same_day_as: savedReference(field.settings?.same_day_as) },
    options: choicesText === field.options.join("\n") ? field.options : choicesText.split("\n").map((choice) => choice.trim()).filter(Boolean),
    sort_order: (index + 1) * 10
  }));
}
