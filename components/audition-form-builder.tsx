"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { AuditionFieldInput, AuditionFieldType, AuditionSectionInput } from "@/lib/auditions";
import { auditionEditorField, customDirectorPacketSection, directorPacketSections, normalizeAuditionEditorKey, serializeAuditionEditorFields, type AuditionEditorField } from "@/lib/audition-form-builder-model";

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
  const addSection = () => {
    const title = "New Section";
    setSections((items) => [...items, { section_key: `${normalizeAuditionEditorKey(title)}_${Date.now()}`, title, description: "", section_type: "custom", sort_order: items.length * 10 + 10 }]);
  };
  const addField = (sectionKey: string) => {
    const editorId = crypto.randomUUID();
    const fieldKey = `question_${editorId.replaceAll("-", "")}`;
    setFields((items) => [...items, {
      ...auditionEditorField({
      section_key: sectionKey, field_key: fieldKey, label: "New Question", field_type: "short_text",
      required: false, options: [], help_text: "", placeholder: "", sensitivity: "standard", profile_field: "", export_group: "custom", sort_order: items.length * 10 + 10, conditional_logic: {}, settings: {}
      }, editorId)
    }]);
  };
  const normalizedSections = sections.map((section, index) => ({ ...section, sort_order: (index + 1) * 10 }));
  const normalizedFields = serializeAuditionEditorFields(fields);

  return (
    <form action={submit} className="stacked-form audition-builder">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="formId" value={formId} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="sectionsJson" value={JSON.stringify(normalizedSections)} />
      <input type="hidden" name="fieldsJson" value={JSON.stringify(normalizedFields)} />
      {sections.map((section, sectionIndex) => (
        <section className="audition-builder-section" key={section.section_key}>
          <div className="audition-builder-heading">
            <div className="form-grid">
              <input aria-label="Section title" value={section.title} onChange={(event) => setSections((items) => items.map((item) => item.section_key === section.section_key ? { ...item, title: event.target.value } : item))} />
              <textarea aria-label="Section description" rows={2} value={section.description} onChange={(event) => setSections((items) => items.map((item) => item.section_key === section.section_key ? { ...item, description: event.target.value } : item))} />
            </div>
            <div className="button-stack">
              <button className="button secondary" type="button" disabled={sectionIndex === 0} onClick={() => setSections((items) => { const next = [...items]; [next[sectionIndex - 1], next[sectionIndex]] = [next[sectionIndex], next[sectionIndex - 1]]; return next; })}>Up</button>
              <button className="button secondary" type="button" disabled={sectionIndex === sections.length - 1} onClick={() => setSections((items) => { const next = [...items]; [next[sectionIndex + 1], next[sectionIndex]] = [next[sectionIndex], next[sectionIndex + 1]]; return next; })}>Down</button>
              <button className="button danger" type="button" onClick={() => { setSections((items) => items.filter((item) => item.section_key !== section.section_key)); setFields((items) => items.filter((item) => item.section_key !== section.section_key)); }}>Remove</button>
            </div>
          </div>
          <div className="stacked-form">
            {fields.filter((field) => field.section_key === section.section_key).map((field) => {
              const globalIndex = fields.findIndex((item) => item === field);
              return (
                <article className="audition-question-editor" key={field.editorId}>
                  <label className="field"><span>Question</span><input value={field.label} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, label: event.target.value } : item))} /></label>
                  <div className="form-row">
                    <label className="field"><span>Answer type</span><select value={field.field_type} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, field_type: event.target.value as AuditionFieldType } : item))}>{fieldTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
                    <PacketSectionPicker value={field.export_group} options={packetSections}
                      onSelect={(group) => setFields((items) => items.map((item) => item.editorId === field.editorId ? { ...item, export_group: group } : item))}
                      onAdd={(group) => {
                        setCustomPacketSections((items) => items.includes(group) ? items : [...items, group]);
                        setFields((items) => items.map((item) => item.editorId === field.editorId ? { ...item, export_group: group } : item));
                      }} />
                  </div>
                  <details>
                    <summary>Advanced</summary>
                    <p className="muted">Field key: <code>{field.field_key}</code>. This identifier stays the same when you edit or reorder the question.</p>
                  </details>
                  <label className="field"><span>Help text</span><textarea rows={2} value={field.help_text} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, help_text: event.target.value } : item))} /></label>
                  {["single_choice", "multiple_choice", "acknowledgement"].includes(field.field_type) ? <label className="field"><span>Choices (one per line)</span><textarea rows={3} value={field.choicesText} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, choicesText: event.target.value } : item))} />{field.field_type !== "acknowledgement" ? <small>Add a choice named Other to give applicants an optional write-in box.</small> : null}</label> : null}
                  {field.field_type==="slot_selector"?<BookingRulesEditor field={field} fields={fields} bookingCategories={bookingCategories} bookingSessions={bookingSessions} onChange={(next)=>setFields((items)=>items.map((item,index)=>index===globalIndex?{...item,...next}:item))}/>:null}
                  <div className="form-actions">
                    <label className="checkbox-inline"><input type="checkbox" checked={field.required} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, required: event.target.checked } : item))} /><span>Required</span></label>
                    <label className="checkbox-inline"><input type="checkbox" checked={field.sensitivity === "sensitive"} onChange={(event) => setFields((items) => items.map((item, index) => index === globalIndex ? { ...item, sensitivity: event.target.checked ? "sensitive" : "standard" } : item))} /><span>Restricted/sensitive</span></label>
                    <button className="button secondary" type="button" disabled={globalIndex === 0} onClick={() => setFields((items) => { const next = [...items]; [next[globalIndex - 1], next[globalIndex]] = [next[globalIndex], next[globalIndex - 1]]; return next; })}>Move up</button>
                    <button className="button danger" type="button" onClick={() => setFields((items) => items.filter((_, index) => index !== globalIndex))}>Remove question</button>
                  </div>
                </article>
              );
            })}
          </div>
          <button className="button secondary" type="button" onClick={() => addField(section.section_key)}>Add question to section</button>
        </section>
      ))}
      {saveResult?.error ? <p className="setup-warning" role="alert">{saveResult.error}</p> : null}
      <div className="form-actions"><button className="button secondary" type="button" onClick={addSection}>Add section</button><button type="submit" disabled={saving}>{saving ? "Saving…" : "Save form builder"}</button></div>
    </form>
  );
}
