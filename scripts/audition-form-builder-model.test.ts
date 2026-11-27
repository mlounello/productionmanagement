import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { auditionEditorField, serializeAuditionEditorFields } from "../lib/audition-form-builder-model.ts";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { standardAuditionFields } from "../lib/auditions.ts";

test("question text, packet labels and choice lines can be edited before serialization", () => {
  const row = auditionEditorField(standardAuditionFields[0], "stable-editor-id");
  const edited = { ...row, fieldKeyText: "Contact Email", packetSectionText: "Contact Details", choicesText: "First choice\n\nSecond choice  " };
  assert.equal(edited.editorId, "stable-editor-id");
  assert.equal(edited.choicesText, "First choice\n\nSecond choice  ");
  const [saved] = serializeAuditionEditorFields([edited]);
  assert.equal(saved.field_key, "contact_email");
  assert.equal(saved.export_group, "contact_details");
  assert.deepEqual(saved.options, ["First choice", "Second choice"]);
  assert.equal("editorId" in saved, false);
});

test("explicit key rename retains same-day and conditional references", () => {
  const booking = standardAuditionFields.find((field) => field.field_type === "slot_selector")!;
  const prerequisite = { ...auditionEditorField(booking, "primary"), fieldKeyText: "Dance Call" };
  const dependent = auditionEditorField({
    ...booking, field_key: "acting_slot", settings: { ...booking.settings, same_day_as: booking.field_key },
    conditional_logic: { field_key: booking.field_key, value: "example" }
  }, "dependent");
  const [first, second] = serializeAuditionEditorFields([prerequisite, dependent]);
  assert.equal(first.field_key, "dance_call");
  assert.equal(second.settings?.same_day_as, "dance_call");
  assert.equal(second.conditional_logic?.field_key, "dance_call");
  assert.equal(second.settings?.booking_category, booking.settings?.booking_category);
});
