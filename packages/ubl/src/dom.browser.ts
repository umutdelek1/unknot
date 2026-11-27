// Browser XML backend (the platform DOMParser). Selected through the "#dom" import
// map in package.json; Node gets ./dom.node.ts instead. Same signature.

/** Parses `text` or throws `Error` with the parser's message. */
export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  // Browsers do not throw; they return a document containing <parsererror>.
  const err = doc.getElementsByTagName("parsererror")[0];
  if (err) throw new Error((err.textContent ?? "XML parse error").trim());
  if (!doc.documentElement) throw new Error("document has no root element");
  return doc;
}
