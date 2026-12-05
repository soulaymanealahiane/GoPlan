/** @type {Readonly<Record<string, string>>} */
const entities = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
/** @param {unknown} value */
export function esc(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => entities[character],
  );
}
