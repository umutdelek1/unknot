// Node (and server-side rendering) XML backend. Selected through the "#dom" import
// map in package.json; browsers get ./dom.browser.ts instead.

import { DOMParser } from "@xmldom/xmldom";

/** Parses `text` or throws `Error` with the parser's message. */
export function parseXml(text: string): Document {
  const problems: string[] = [];
  const parser = new DOMParser({
    onError: (level, message) => {
      if (level !== "warning") problems.push(message);
    },
  });
  let doc: Document;
  try {
    doc = parser.parseFromString(text, "application/xml") as unknown as Document;
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : String(e));
  }
  if (problems.length > 0) throw new Error(problems[0]);
  if (!doc.documentElement) throw new Error("document has no root element");
  return doc;
}
