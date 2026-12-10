import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { minify, pretty } from "./format";

export default defineTool({
  id: "xml-formatter",
  name: "XML Formatter & Validator",
  short: "Format, minify and validate XML with exact error positions, and convert it to JSON.",
  category: "json-data",
  keywords: [
    "xml formatter",
    "xml beautifier",
    "xml validator",
    "pretty print xml",
    "minify xml",
    "xml to json",
    "soap xml",
    "xml lint",
  ],
  aliases: ["xml", "xmlfmt", "xml2json"],
  runtime: "pure",
  input: z.object({
    xml: z
      .string()
      .describe("XML document or fragment")
      .meta({ widget: "code", lang: "xml", placeholder: '<note><to>Asha</to><body lang="en">Hello</body></note>' }),
    mode: z.enum(["format", "minify", "json"]).default("format").describe("Pretty-print, minify, or convert to JSON"),
    indent: z
      .enum(["2", "4", "tab"])
      .default("2")
      .describe("Indentation")
      .meta({ showWhen: { mode: ["format"] } }),
    keepComments: z
      .boolean()
      .default(true)
      .describe("Keep comments when minifying")
      .meta({ showWhen: { mode: ["minify"] } }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Well-formed XML"),
    output: z.string(),
    elements: z.number().int(),
    root: z.string(),
    error: z.object({ message: z.string(), line: z.number().int(), column: z.number().int() }).nullable(),
  }),
  primary: "xml",
  async run({ xml, mode, indent, keepComments }) {
    if (!xml.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste XML, such as a SOAP response, an RSS feed or a Maven pom.xml.",
      });
    const { XMLParser, XMLValidator } = await import("fast-xml-parser");
    const text = xml.replace(/^﻿/, "");
    const check = XMLValidator.validate(text, { allowBooleanAttributes: true });
    if (check !== true) {
      const { msg, line, col } = check.err;
      return {
        summary: `Invalid XML: ${msg} (line ${line}, column ${col})`,
        valid: false,
        output: "",
        elements: 0,
        root: "",
        error: { message: msg, line, column: col },
      };
    }
    const elements = (text.match(/<[A-Za-z_][^\s/>]*/g) ?? []).length;
    const root = /<([A-Za-z_][\w:.-]*)/.exec(text.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[\s\S]*?>/g, ""))?.[1] ?? "";
    let output: string;
    if (mode === "json") {
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@",
        textNodeName: "#text",
        parseTagValue: false,
        parseAttributeValue: false,
        trimValues: true,
        allowBooleanAttributes: true,
        processEntities: true,
        htmlEntities: false,
      });
      output = JSON.stringify(parser.parse(text), null, 2);
    } else if (mode === "minify") output = minify(text, keepComments);
    else output = pretty(text, indent === "tab" ? "\t" : " ".repeat(Number(indent)));
    const label =
      mode === "json" ? "converted to JSON" : mode === "minify" ? `minified to ${output.length} characters` : "formatted";
    return {
      summary: `Valid XML · <${root}> · ${elements} element${elements === 1 ? "" : "s"} · ${label}`,
      valid: true,
      output,
      elements,
      root,
      error: null,
    };
  },
  examples: [
    {
      name: "Format a SOAP response",
      input: {
        xml: '<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><GetPriceResponse><Price currency="INR">499.00</Price><InStock/></GetPriceResponse></soap:Body></soap:Envelope>',
      },
      expect: {
        summary: "Valid XML · <soap:Envelope> · 5 elements · formatted",
        valid: true,
        output:
          '<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n  <soap:Body>\n    <GetPriceResponse>\n      <Price currency="INR">499.00</Price>\n      <InStock/>\n    </GetPriceResponse>\n  </soap:Body>\n</soap:Envelope>',
        elements: 5,
        root: "soap:Envelope",
        error: null,
      },
    },
    {
      name: "Mismatched closing tag",
      input: { xml: "<order>\n  <id>42</id>\n  <item>Book</items>\n</order>" },
      expect: (o: unknown) =>
        (o as { valid: boolean; error: { line: number } }).valid === false && (o as { error: { line: number } }).error.line === 3,
    },
    {
      name: "RSS item to JSON",
      input: {
        xml: '<item><title>Release 0.2</title><link>https://toolshed.co.in/changelog/</link><category domain="tags">tools</category></item>',
        mode: "json",
      },
      expect: (o: unknown) => JSON.parse((o as { output: string }).output).item.category["@domain"] === "tags",
    },
  ],
  related: ["json-formatter", "yaml-json", "string-escape", "toml-json"],
  seo: {
    title: "XML Formatter & Validator - pretty print, minify, JSON",
    description:
      "Format and validate XML with the exact line and column of errors, minify it, or convert it to JSON. Text, attributes and CDATA are kept exactly as written.",
    intro:
      "Paste XML to pretty-print it, minify it or convert it to JSON. If it isn't well-formed, you get the error with its line and column.",
    body: `## Formatting without changing your data

The formatter puts each element on its own line and indents it by depth. Elements that contain only text stay on one line, such as \`<Price currency="INR">499.00</Price>\`, and empty elements are written as they were. It doesn't reparse and rebuild the document, so:

- Attribute values, quotes and order are kept exactly; only the whitespace between attributes is tidied.
- Comments, CDATA sections, processing instructions and the DOCTYPE are copied as they are.
- Entities like \`&amp;\` and \`&#x20B9;\` aren't decoded.

Text in mixed content (text next to child elements) is trimmed and put on its own line. That's fine for data formats like SOAP, RSS, Maven and Android XML, but it changes whitespace in documents where it matters, such as XHTML or DocBook prose.

## Validation

Before formatting, the document is checked for well-formedness: matching start and end tags, one root element, quoted attribute values, no duplicate attributes, and properly closed comments and CDATA. The first error is reported with its line and column, such as "Expected closing tag 'item' (opened in line 3, col 3) instead of closing tag 'items'." Validation against a DTD or XML Schema (XSD) isn't done.

## Minify

Minifying removes indentation and line breaks between tags and collapses runs of whitespace inside text to a single space. Comments are kept unless you turn that off. CDATA content is left untouched.

## XML to JSON

The JSON conversion follows the common convention used by \`fast-xml-parser\` and similar libraries: attributes become keys prefixed with \`@\`, repeated child elements become arrays, an element's text becomes a string, and mixed text sits under \`#text\`. Values stay strings, so \`<zip>007</zip>\` keeps its leading zeros. There's no single standard mapping from XML to JSON, so check the shape before relying on it, especially for elements that appear once in one document and several times in another.

Nothing is uploaded: parsing runs in your browser, and external entities and DTDs are never fetched.`,
    faq: [
      {
        q: "Does the formatter change my XML?",
        a: "Only whitespace between tags and between attributes. Attribute values, entities, comments, CDATA and processing instructions are copied as written. Text in mixed content is trimmed.",
      },
      {
        q: "Can it validate against an XSD schema?",
        a: "No. It checks that the XML is well-formed (correct nesting, quoting and closing), which catches most copy-paste and generation errors. Schema validation needs a full XML Schema processor, such as xmllint --schema.",
      },
      {
        q: "How are attributes represented in JSON?",
        a: 'As keys starting with @, next to the child elements: <price currency="INR">499</price> becomes {"price": {"@currency": "INR", "#text": "499"}}.',
      },
    ],
  },
  since: "2026-12-10",
});
