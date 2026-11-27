import type { ReactNode } from "react";

export function WorkspaceHeading({ title, context, description, actions }: {
  title: ReactNode;
  context?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return <header className="workspace-heading">
    <div>
      {context ? <p className="eyebrow">{context}</p> : null}
      <h2>{title}</h2>
      {description ? <p className="muted">{description}</p> : null}
    </div>
    {actions ? <div className="form-actions">{actions}</div> : null}
  </header>;
}
