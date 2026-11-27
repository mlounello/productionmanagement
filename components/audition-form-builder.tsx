"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { AuditionDraftPreview } from "@/components/audition-draft-preview";
import { WorkspaceHeading } from "@/components/ui/workspace-heading";
import type { AuditionFieldInput, AuditionFieldType, AuditionSectionInput } from "@/lib/auditions";
import { auditionEditorField, customDirectorPacketSection, directorPacketSections, moveAuditionBuilderItem, serializeAuditionEditorFields, type AuditionEditorField } from "@/lib/audition-form-builder-model";

type Section = AuditionSectionInput & { id?: string };
type Field = AuditionFieldInput & { id?: string };
type BookingSession = { id: string; title: string; bookingCategory: string; startsAt: string };

function PacketSectionPicker({ value, options, onSelect, onAdd }: {
  value: string;
  options: ReturnType<typeof directorPacketSections>;
  onSelect: (value: string) => void;
  onAdd: (value: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLSelectElement>(null);
  const customInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adding) customInput.current?.focus(); }, [adding]);
  const close = () => {
    setAdding(false);
    setName("");
    setError("");
    picker.current?.focus();
  };
  const add = () => {
    const group = customDirectorPacketSection(name);
    if (!group) {
      setError("Enter a section name with letters or numbers. Reviewer notes is already a separate packet option.");
      customInput.current?.focus();
      return;
    }
    onAdd(group);
    close();
  };
  return <div className="stacked-form">
    <label className="field">
      <span>Include in director packet under</span>
      <select ref={picker} value={adding ? "add" : `group:${value}`} onChange={(event) => {
        if (event.target.value === "add") setAdding(true);
        else { onSelect(event.target.value.slice("group:".length)); setAdding(false); setName(""); setError(""); }
      }}>
        {options.map((option) => <option key={option.value} value={`group:${option.value}`}>{option.label}</option>)}
        <option value="add">Add a section…</option>
      </select>
      <small>Groups questions for export. This does not change who can see answers.</small>
    </label>
    {adding ? <div className="stacked-form">
      <label className="field"><span>New packet section name</span><input ref={customInput} value={name} maxLength={80}
        aria-invalid={Boolean(error)}
        onChange={(event) => { setName(event.target.value); setError(""); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") { event.preventDefault(); add(); }
          if (event.key === "Escape") { event.preventDefault(); close(); }
        }} /></label>
      {error ? <p role="alert" className="setup-warning">{error}</p> : null}
      <div className="form-actions">
        <button className="button secondary" type="button" onClick={add}>Add packet section</button>
        <button className="button secondary" type="button" onClick={close}>Cancel</button>
      </div>
    </div> : null}
  </div>;
}

const fieldTypes: Array<{ value: AuditionFieldType; label: string }> = [
  { value: "short_text", label: "Short text" }, { value: "long_text", label: "Long text" },
  { value: "email", label: "Email" }, { value: "phone", label: "Phone" },
  { value: "single_choice", label: "Single choice" }, { value: "multiple_choice", label: "Multiple choice" },
  { value: "yes_no", label: "Yes / No" }, { value: "acknowledgement", label: "Acknowledgement" },
  { value: "file", label: "File upload" }, { value: "role_selector", label: "Project role selector" },
  { value: "slot_selector", label: "Audition slot selector" }
];

function sessionLabel(session:BookingSession){return `${session.title} · ${new Date(session.startsAt).toLocaleString("en-US",{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/New_York"})}`;}

function BookingRulesEditor({field,fields,bookingCategories,bookingSessions,onChange}:{field:Field;fields:Field[];bookingCategories:Array<{value:string;label:string}>;bookingSessions:BookingSession[];onChange:(field:Field)=>void}){
  const settings=field.settings??{};const dependencyKey=settings.same_day_as??"";const dependency=fields.find((candidate)=>candidate.field_key===dependencyKey);const dependencyCategory=dependency?.settings?.booking_category??"general";const targetCategory=settings.booking_category??"general";const sourceSessions=bookingSessions.filter((session)=>session.bookingCategory===dependencyCategory);const targetSessions=bookingSessions.filter((session)=>session.bookingCategory===targetCategory);const mode=settings.dependency_filter??"same_day";const sessionMap=settings.session_map??{};
  const updateSettings=(changes:Partial<NonNullable<Field["settings"]>>)=>onChange({...field,settings:{...settings,...changes}});
  const toggle=(sourceId:string,targetId:string,checked:boolean)=>{const current=sessionMap[sourceId]??[];const next=checked?Array.from(new Set([...current,targetId])):current.filter((id)=>id!==targetId);updateSettings({session_map:{...sessionMap,[sourceId]:next}});};
  return <fieldset><legend>Booking requirement rules</legend><p className="muted">Use one audition slot selector question for each booking the applicant must make. A dependent booking can unlock by day or by an exact block-to-block answer map.</p><div className="form-row"><label className="field"><span>Audition block type shown by this question</span><select value={targetCategory} onChange={(event)=>updateSettings({booking_category:event.target.value})}>{bookingCategories.map((category)=><option key={category.value} value={category.value}>{category.label}</option>)}</select><small>These choices come directly from the audition blocks created for this project.</small>{bookingCategories.length===0?<small className="setup-warning">Create an audition block first, then return here to select its type.</small>:null}</label><label className="field"><span>Unlock after booking question</span><select value={dependencyKey} onChange={(event)=>updateSettings({same_day_as:event.target.value,session_map:{}})}><option value="">No booking dependency</option>{fields.filter((candidate)=>candidate.field_type==="slot_selector"&&candidate!==field&&candidate.sort_order<field.sort_order).map((candidate)=><option key={candidate.field_key} value={candidate.field_key}>{candidate.label}</option>)}</select><small>The prerequisite booking question must appear earlier in the form.</small></label></div>{dependencyKey?<label className="field"><span>How should the first booking filter this one?</span><select value={mode} onChange={(event)=>updateSettings({dependency_filter:event.target.value as "same_day"|"mapped_sessions"})}><option value="same_day">Show every matching-category time on the same day</option><option value="mapped_sessions">Show only specifically mapped audition blocks</option></select></label>:null}{dependencyKey&&mode==="mapped_sessions"?<div className="audition-session-map"><p><strong>Answer-to-answer block map</strong></p><p className="muted">For each possible answer in “{dependency?.label},” select exactly which {field.label} block or blocks should become available.</p>{sourceSessions.length&&targetSessions.length?sourceSessions.map((source)=><div className="audition-session-map-row" key={source.id}><strong>{sessionLabel(source)} opens:</strong><div className="choice-grid">{targetSessions.map((target)=><label className="checkbox-card" key={target.id}><input type="checkbox" checked={(sessionMap[source.id]??[]).includes(target.id)} onChange={(event)=>toggle(source.id,target.id,event.target.checked)}/><span>{sessionLabel(target)}</span></label>)}</div></div>):<p className="setup-warning">The source and destination questions must each reference a booking category with current audition blocks.</p>}</div>:null}<div className="form-row"><label className="field"><span>Only unlock after this non-booking question</span><select value={field.conditional_logic?.field_key??""} onChange={(event)=>onChange({...field,conditional_logic:{...field.conditional_logic,field_key:event.target.value}})}><option value="">Always applies</option>{fields.filter((candidate)=>candidate.field_type!=="slot_selector"&&candidate!==field&&candidate.sort_order<field.sort_order).map((candidate)=><option key={candidate.field_key} value={candidate.field_key}>{candidate.label}</option>)}</select></label><label className="field"><span>When the answer is</span><input value={field.conditional_logic?.value??""} placeholder="Yes or a choice label" onChange={(event)=>onChange({...field,conditional_logic:{...field.conditional_logic,value:event.target.value}})}/></label></div></fieldset>;
}

export function AuditionFormBuilder({ projectId, formId, revision, initialSections, initialFields, existingPacketSections, bookingCategories, bookingSessions, action }: {
  projectId: string;
  formId: string;
  revision: string;
  initialSections: Section[];
  initialFields: Field[];
  existingPacketSections: string[];
  bookingCategories: Array<{ value: string; label: string }>;
  bookingSessions: BookingSession[];
  action: (previous: { error: string } | null, formData: FormData) => Promise<{ error: string }>;
}) {
  const [sections, setSections] = useState(initialSections);
  const [fields, setFields] = useState<AuditionEditorField[]>(() => initialFields.map((field, index) =>
    auditionEditorField(field, field.id ?? `initial-${index}`)
  ));
  const [customPacketSections, setCustomPacketSections] = useState<string[]>([]);
  const packetSections = directorPacketSections([...existingPacketSections, ...initialFields.map((field) => field.export_group), ...customPacketSections]);
  const [saveResult, submit, saving] = useActionState(action, null);
  const [selectedSection, setSelectedSection] = useState(initialSections[0]?.section_key ?? "");
  const [selectedField, setSelectedField] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const outlineHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const saveError = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (showPreview) previewHeading.current?.focus(); }, [showPreview]);
  useEffect(() => { if (saveResult?.error) saveError.current?.focus(); }, [saveResult]);
  const focusEditor = useRef(false);
  useEffect(() => {
    if (!focusEditor.current) return;
    focusEditor.current = false;
    editorHeading.current?.focus();
  }, [selectedSection, selectedField]);

  const select = (sectionKey: string, fieldId = "") => {
    if (selectedSection === sectionKey && selectedField === fieldId) {
      editorHeading.current?.focus();
      return;
    }
    focusEditor.current = true;
    setSelectedSection(sectionKey);
    setSelectedField(fieldId);
  };
  const addSection = () => {
    const sectionKey = `section_${crypto.randomUUID().replaceAll("-", "")}`;
    setSections((items) => [...items, { section_key: sectionKey, title: "New Section", description: "", section_type: "custom", sort_order: items.length * 10 + 10 }]);
    select(sectionKey);
    setAnnouncement("Section added. Save the draft to keep it.");
  };
  const addField = (sectionKey: string) => {
    const editorId = crypto.randomUUID();
    const fieldKey = `question_${editorId.replaceAll("-", "")}`;
    setFields((items) => [...items, auditionEditorField({
      section_key: sectionKey, field_key: fieldKey, label: "New Question", field_type: "short_text",
      required: false, options: [], help_text: "", placeholder: "", sensitivity: "standard",
      profile_field: "", export_group: "custom", sort_order: items.length * 10 + 10, conditional_logic: {}, settings: {}
    }, editorId)]);
    select(sectionKey, editorId);
    setAnnouncement("Question added. Save the draft to keep it.");
  };
  const sectionIndex = sections.findIndex((item) => item.section_key === selectedSection);
  const section = sections[sectionIndex];
  const sectionFields = fields.filter((item) => item.section_key === selectedSection);
  const field = sectionFields.find((item) => item.editorId === selectedField);
  const questionIndex = sectionFields.findIndex((item) => item.editorId === selectedField);
  const updateField = (changes: Partial<AuditionEditorField>) => {
    setFields((items) => items.map((item) => item.editorId === selectedField ? { ...item, ...changes } : item));
  };
  const normalizedSections = sections.map((item, index) => ({ ...item, sort_order: (index + 1) * 10 }));
  const normalizedFields = serializeAuditionEditorFields(fields);
  const orderedEditorFields = fields.map((item, index) => ({ ...item, sort_order: normalizedFields[index].sort_order }));
  const orderedField = orderedEditorFields.find((item) => item.editorId === selectedField);
  const draftChanged = JSON.stringify(normalizedSections) !== JSON.stringify(initialSections.map((item, index) => ({ ...item, sort_order: (index + 1) * 10 }))) ||
    JSON.stringify(normalizedFields) !== JSON.stringify(serializeAuditionEditorFields(initialFields.map((item, index) => auditionEditorField(item, String(index)))));

  return (
    <form action={submit} className="stacked-form audition-builder" aria-busy={saving}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="formId" value={formId} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="sectionsJson" value={JSON.stringify(normalizedSections)} />
      <input type="hidden" name="fieldsJson" value={JSON.stringify(normalizedFields)} />
      <WorkspaceHeading title="Form builder" context="Editable draft" description="Choose a section or question from the outline. Saving does not publish the form."
        actions={<>
          <button className="button secondary" type="button" aria-expanded={showPreview} onClick={() => setShowPreview((open) => !open)}>
            {showPreview ? "Hide draft preview" : "Show draft preview"}
          </button>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button>
        </>} />
      <p className="muted" role="status">{saving ? "Saving draft…" : draftChanged ? "Unsaved edits" : "No unsaved edits"}{announcement ? ` · ${announcement}` : ""}</p>
      {saveResult?.error ? <p className="setup-warning" role="alert" ref={saveError} tabIndex={-1}>{saveResult.error}</p> : null}
      <fieldset className="audition-builder-panes" disabled={saving}>
        <div className={`audition-builder-layout${showPreview ? " with-preview" : ""}`}>
        <nav className="audition-builder-outline" aria-label="Form outline">
          <h3 ref={outlineHeading} tabIndex={-1}>Sections and questions</h3>
          <ol className="audition-outline-list">
            {sections.map((item) => <li key={item.section_key}>
              <button type="button" className="audition-outline-item" aria-current={item.section_key === selectedSection && !field ? "true" : undefined}
                onClick={() => select(item.section_key)}><strong>{item.title || "Untitled section"}</strong></button>
              {item.section_key === selectedSection ? <ol className="audition-outline-list audition-outline-questions">
                {sectionFields.map((question) => <li key={question.editorId}><button type="button" className="audition-outline-item"
                  aria-current={question.editorId === selectedField ? "true" : undefined} onClick={() => select(item.section_key, question.editorId)}>
                  {question.label || "Untitled question"}
                </button></li>)}
              </ol> : null}
            </li>)}
          </ol>
          <button className="button secondary" type="button" onClick={addSection}>Add section</button>
        </nav>

        <section className="audition-question-editor">
          <h3 ref={editorHeading} tabIndex={-1}>{field ? "Edit question" : section ? "Edit section" : "No section selected"}</h3>
          <div className="form-actions">
            <button className="button secondary" type="button" onClick={() => outlineHeading.current?.focus()}>Back to outline</button>
            {section ? <button className="button secondary" type="button" onClick={() => addField(section.section_key)}>Add question</button> : null}
          </div>
          {field && section ? <div className="stacked-form" key={field.editorId}>
            <label className="field"><span>Question</span><input value={field.label} onChange={(event) => updateField({ label: event.target.value })} /></label>
            <label className="field"><span>Answer type</span><select value={field.field_type} onChange={(event) => updateField({ field_type: event.target.value as AuditionFieldType })}>
              {fieldTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select></label>
            <label className="checkbox-inline"><input type="checkbox" checked={field.required} onChange={(event) => updateField({ required: event.target.checked })} /><span>Required</span></label>
            <label className="field"><span>Help text</span><textarea rows={2} value={field.help_text} onChange={(event) => updateField({ help_text: event.target.value })} /></label>
            {["single_choice", "multiple_choice", "acknowledgement"].includes(field.field_type) ? <label className="field">
              <span>Choices (one per line)</span><textarea rows={3} value={field.choicesText} onChange={(event) => updateField({ choicesText: event.target.value })} />
              {field.field_type !== "acknowledgement" ? <small>Add a choice named Other to give applicants an optional write-in box.</small> : null}
            </label> : null}
            {orderedField?.field_type === "slot_selector" ? <details className="drawer-section"><summary>Booking rules</summary>
              <BookingRulesEditor field={orderedField} fields={orderedEditorFields} bookingCategories={bookingCategories} bookingSessions={bookingSessions} onChange={updateField} />
            </details> : null}
            <details className="drawer-section"><summary>Reporting</summary>
              <PacketSectionPicker value={field.export_group} options={packetSections}
                onSelect={(group) => updateField({ export_group: group })}
                onAdd={(group) => {
                  setCustomPacketSections((items) => items.includes(group) ? items : [...items, group]);
                  updateField({ export_group: group });
                }} />
            </details>
            <details className="drawer-section"><summary>Privacy{field.sensitivity === "sensitive" ? " · Restricted" : ""}</summary>
              <label className="checkbox-inline"><input type="checkbox" checked={field.sensitivity === "sensitive"} onChange={(event) => updateField({ sensitivity: event.target.checked ? "sensitive" : "standard" })} /><span>Restricted/sensitive</span></label>
            </details>
            <details className="drawer-section"><summary>Advanced</summary>
              <p className="muted">Field key: <code>{field.field_key}</code>. This identifier stays the same when you edit or reorder the question.</p>
            </details>
            <div className="form-actions">
              {([-1, 1] as const).map((direction) => <button type="button" className="button secondary" key={direction}
                disabled={direction === -1 ? questionIndex === 0 : questionIndex === sectionFields.length - 1}
                onClick={() => {
                  setFields((items) => moveAuditionBuilderItem(items, items.findIndex((item) => item.editorId === field.editorId), direction, (item) => item.section_key === section.section_key));
                  setAnnouncement(direction === -1 ? "Question moved up." : "Question moved down.");
                  editorHeading.current?.focus();
                }}>{direction === -1 ? "Move question up" : "Move question down"}</button>)}
              <button className="button danger" type="button" onClick={() => {
                if (!window.confirm(`Remove “${field.label || "Untitled question"}” from this draft?`)) return;
                setFields((items) => items.filter((item) => item.editorId !== field.editorId));
                select(section.section_key);
                setAnnouncement("Question removed from this draft.");
              }}>Remove question</button>
            </div>
          </div> : section ? <div className="stacked-form">
            <label className="field"><span>Section title</span><input value={section.title} onChange={(event) => setSections((items) => items.map((item) => item.section_key === section.section_key ? { ...item, title: event.target.value } : item))} /></label>
            <label className="field"><span>Section description</span><textarea rows={3} value={section.description} onChange={(event) => setSections((items) => items.map((item) => item.section_key === section.section_key ? { ...item, description: event.target.value } : item))} /></label>
            <div className="form-actions">
              {([-1, 1] as const).map((direction) => <button type="button" className="button secondary" key={direction}
                disabled={direction === -1 ? sectionIndex === 0 : sectionIndex === sections.length - 1}
                onClick={() => {
                  setSections((items) => moveAuditionBuilderItem(items, items.findIndex((item) => item.section_key === selectedSection), direction));
                  setAnnouncement(direction === -1 ? "Section moved up." : "Section moved down.");
                  editorHeading.current?.focus();
                }}>{direction === -1 ? "Move section up" : "Move section down"}</button>)}
              <button className="button danger" type="button" onClick={() => {
                if (!window.confirm(`Remove “${section.title || "Untitled section"}” and its ${sectionFields.length} question(s) from this draft?`)) return;
                setSections((items) => items.filter((item) => item.section_key !== selectedSection));
                setFields((items) => items.filter((item) => item.section_key !== selectedSection));
                select((sections[sectionIndex + 1] ?? sections[sectionIndex - 1])?.section_key ?? "");
                setAnnouncement("Section removed from this draft.");
              }}>Remove section</button>
            </div>
          </div> : <p className="muted">Add a section to start building the form.</p>}
        </section>
        {showPreview ? <aside className="audition-builder-preview">
          <h3 ref={previewHeading} tabIndex={-1}>Applicant preview</h3>
          <AuditionDraftPreview section={section} fields={normalizedFields.filter((item) => item.section_key === selectedSection)} />
        </aside> : null}
        </div>
      </fieldset>
      <div className="form-actions"><button type="submit" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button></div>
    </form>
  );
}
