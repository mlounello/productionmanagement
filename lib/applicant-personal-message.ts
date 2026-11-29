/** Personal notes are plain text, not templates. Never expand placeholders inside them. */
export function applicantPersonalMessageHtml(message?: string | null) {
  if (!message?.trim()) return "";
  const escaped = message.trim().replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
  return escaped.split(/\r?\n[ \t]*\r?\n/).map((paragraph) => `<p>${paragraph.replace(/\r?\n/g, "<br />")}</p>`).join("");
}
