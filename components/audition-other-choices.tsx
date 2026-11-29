"use client";

import { useState } from "react";
import { auditionOtherInputName, AUDITION_OTHER_MAX_LENGTH, isAuditionOtherOption } from "@/lib/audition-other-choice";

export function AuditionOtherChoices({ fieldKey, options, selected, multiple, required, initialDetail }: {
  fieldKey: string; options: string[]; selected: string[]; multiple: boolean; required: boolean; initialDetail?: string;
}) {
  const [otherSelected, setOtherSelected] = useState(selected.some(isAuditionOtherOption));
  const otherIndex = options.findIndex(isAuditionOtherOption);
  return <div className="choice-grid">
    {options.map((option, index) => {
      const other = isAuditionOtherOption(option);
      const choice = <label className="checkbox-card">
        <input type={multiple ? "checkbox" : "radio"} name={fieldKey} value={option}
          required={required && !multiple} defaultChecked={selected.includes(option)}
          onChange={(event) => {
            if (other || !multiple) setOtherSelected(other && event.currentTarget.checked);
          }} />
        <span>{option}</span>
      </label>;
      return index === otherIndex ? <div className="audition-other-choice" key={index}>
        {choice}
        <label className="field">
          <span>Other (please specify, optional)</span>
          <input type="text" name={auditionOtherInputName(fieldKey)} maxLength={AUDITION_OTHER_MAX_LENGTH} defaultValue={initialDetail}
            disabled={!otherSelected} placeholder={otherSelected ? "Type your answer" : "Select Other to type"} />
        </label>
      </div> : <div key={index}>{choice}</div>;
    })}
  </div>;
}
