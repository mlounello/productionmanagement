export const AUDITION_OTHER_DETAILS = "$other";
export const AUDITION_OTHER_MAX_LENGTH = 300;

export const isAuditionOtherOption = (value: unknown) =>
  typeof value === "string" && value.trim().toLowerCase() === "other";

export const isAuditionOtherField = (type: string, options: unknown) =>
  (type === "single_choice" || type === "multiple_choice") &&
  Array.isArray(options) && options.some(isAuditionOtherOption);

export const auditionOtherInputName = (key: string) => `$other:${key}`;

export function auditionOtherDetail(value: unknown, detail: unknown) {
  const choices = Array.isArray(value) ? value : [value];
  return choices.some(isAuditionOtherOption) && typeof detail === "string" ? detail.trim() : "";
}

export function auditionAnswerWithOther(answers: Record<string, unknown>, key: string): unknown {
  const raw = answers[key];
  const details = answers[AUDITION_OTHER_DETAILS];
  if (!details || typeof details !== "object" || !Object.hasOwn(details, key)) return raw;
  const detail = auditionOtherDetail(raw, (details as Record<string, unknown>)[key]);
  if (!detail) return raw;
  const format = (value: unknown) => isAuditionOtherOption(value) ? `${value}: ${detail}` : value;
  return Array.isArray(raw) ? raw.map(format) : format(raw);
}
