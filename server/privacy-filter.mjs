 /** @param {unknown} value @returns {unknown} */
// Mask common contact details in student input before provider processing.
export function scrubStudentInput(value) {
  if (typeof value === "string")
    return value
      .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email removed]")
      .replace(
        /(?<![\w-])\+[1-9]\d{0,2}(?:[ ().-]*\d){7,12}(?!\d)/g,
        "[phone removed]",
      )
      .replace(
        /\b(?:student\s+id|national\s+id|cin|cnie)\s*[:#-]?\s*[a-z]{0,3}\d{4,12}\b/gi,
        "[ID removed]",
      )
      .replace(
        /(?<![\w-])(?:\+212|00212|0)[\s().-]*[5-7](?:[\s().-]*\d){8}(?!\d)/g,
        "[phone removed]",
      );
  if (Array.isArray(value)) return value.map(scrubStudentInput);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        scrubStudentInput(item),
      ]),
    );
  return value;
}
