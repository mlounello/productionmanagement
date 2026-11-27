import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { auditionEditorField, customDirectorPacketSection, directorPacketSections, moveAuditionBuilderItem, serializeAuditionEditorFields } from "../lib/audition-form-builder-model.ts";
// @ts-expect-error Node's built-in TypeScript loader requires the extension.
import { standardAuditionFields } from "../lib/auditions.ts";

test("edits and packet section changes keep the saved question key", () => {
  const row = auditionEditorField(standardAuditionFields[0], "stable-editor-id");
  const edited = { ...row, label: "Contact email", export_group: "contact_details", choicesText: "First choice\n\nSecond choice  " };
  assert.equal(edited.editorId, "stable-editor-id");
  assert.equal(edited.choicesText, "First choice\n\nSecond choice  ");
  const [saved] = serializeAuditionEditorFields([edited]);
  assert.equal(saved.field_key, row.field_key);
  assert.equal(saved.export_group, "contact_details");
  assert.deepEqual(saved.options, ["First choice", "Second choice"]);
  assert.equal("editorId" in saved, false);
});

test("wording edits and reordering retain same-day and conditional references", () => {
  const booking = standardAuditionFields.find((field) => field.field_type === "slot_selector")!;
  const prerequisite = { ...auditionEditorField(booking, "primary"), label: "Dance Call" };
  const dependent = auditionEditorField({
    ...booking, field_key: "acting_slot", settings: { ...booking.settings, same_day_as: booking.field_key },
    conditional_logic: { field_key: booking.field_key, value: "example" }
  }, "dependent");
  const [savedDependent, savedPrerequisite] = serializeAuditionEditorFields([dependent, prerequisite]);
  assert.equal(savedPrerequisite.field_key, booking.field_key);
  assert.equal(savedDependent.settings?.same_day_as, booking.field_key);
  assert.equal(savedDependent.conditional_logic?.field_key, booking.field_key);
  assert.equal(savedDependent.settings?.booking_category, booking.settings?.booking_category);
});

test("packet picker deduplicates defaults and preserves exact legacy category values", () => {
  const options = directorPacketSections(["contact", "music_notes", "music_notes", "Local-Group"]);
  assert.equal(options.filter((option) => option.value === "contact").length, 1);
  assert.deepEqual(options.find((option) => option.value === "music_notes"), { value: "music_notes", label: "Music notes" });
  assert.equal(options.filter((option) => option.value === "Local-Group").length, 1);
  assert.equal(customDirectorPacketSection(" Résumé Materials "), "resume_materials");
  assert.equal(customDirectorPacketSection("Reviewer notes"), "");
  assert.equal(customDirectorPacketSection("..."), "");
});

test("moving a question within its section leaves other sections and identifiers alone", () => {
  const items = [
    { id: "first", section: "contact" },
    { id: "booking", section: "slots" },
    { id: "second", section: "contact" }
  ];
  const contact = (item: typeof items[number]) => item.section === "contact";
  assert.deepEqual(moveAuditionBuilderItem(items, 2, -1, contact).map((item) => item.id), ["second", "booking", "first"]);
  assert.equal(moveAuditionBuilderItem(items, 0, -1, contact), items);
  assert.equal(moveAuditionBuilderItem(items, -1, 1, contact), items);
});
