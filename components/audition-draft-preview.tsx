import { AuditionOtherChoices } from "@/components/audition-other-choices";
import { isAuditionOtherField } from "@/lib/audition-other-choice";
import type { AuditionFieldInput, AuditionSectionInput } from "@/lib/auditions";

export function AuditionDraftPreview({ section, fields }: {
  section: AuditionSectionInput | undefined;
  fields: AuditionFieldInput[];
}) {
  return <div className="audition-draft-preview">
    <p className="muted">Unsaved draft · Read-only. Use the saved staff preview to see the full form and project booking choices.</p>
    {section ? <fieldset disabled>
      <legend>{section.title || "Untitled section"}</legend>
      {section.description ? <p className="muted">{section.description}</p> : null}
      {fields.length ? fields.map((field) => {
        const prompt = <>{field.label || "Untitled question"}{field.required ? " *" : ""}</>;
        const help = field.help_text ? <small>{field.help_text}</small> : null;
        const options = field.field_type === "yes_no" ? ["Yes", "No"] : field.options;
        const multiple = field.field_type === "multiple_choice" || field.field_type === "acknowledgement";
        if (["single_choice", "multiple_choice", "acknowledgement", "yes_no"].includes(field.field_type)) {
          return <fieldset className="audition-choice-field field" key={field.field_key}>
            <legend>{prompt}</legend>{help}
            {isAuditionOtherField(field.field_type, options)
              ? <AuditionOtherChoices fieldKey={`preview:${field.field_key}`} options={options} selected={[]} multiple={multiple} required={false} />
              : <div className="choice-grid">{options.map((option, index) => <label className="checkbox-card" key={index}>
                <input type={multiple ? "checkbox" : "radio"} /><span>{option}</span>
              </label>)}</div>}
          </fieldset>;
        }
        if (field.field_type === "slot_selector" || field.field_type === "role_selector") {
          return <div className="field" key={field.field_key}><strong>{prompt}</strong>{help}
            <small>{field.field_type === "slot_selector" ? "Available audition times appear here on the actual form." : "Available production roles appear here on the actual form."}</small>
          </div>;
        }
        return <label className="field" key={field.field_key}><span>{prompt}</span>{help}
          {field.field_type === "long_text" ? <textarea rows={3} placeholder={field.placeholder} /> : <input
            type={field.field_type === "file" ? "file" : field.field_type === "email" ? "email" : field.field_type === "phone" ? "tel" : "text"}
            placeholder={field.placeholder} />}
        </label>;
      }) : <p className="muted">No questions in this section yet.</p>}
    </fieldset> : null}
  </div>;
}
