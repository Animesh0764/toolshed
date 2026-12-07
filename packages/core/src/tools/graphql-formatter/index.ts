import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type GqlError = { message: string; locations?: { line: number; column: number }[] };

export default defineTool({
  id: "graphql-formatter",
  name: "GraphQL Formatter",
  short: "Format or minify GraphQL queries and schemas, with exact syntax errors and query checks.",
  category: "api",
  keywords: [
    "graphql formatter",
    "graphql prettify",
    "format graphql query",
    "graphql minify",
    "graphql beautifier",
    "graphql validator",
    "graphql sdl formatter",
  ],
  aliases: ["graphql", "gql"],
  runtime: "pure",
  input: z.object({
    graphql: z.string().describe("GraphQL query, mutation, fragment or schema (SDL)").meta({ widget: "code", lang: "graphql" }),
    mode: z.enum(["format", "minify"]).default("format").describe("Output"),
  }),
  output: z.object({
    summary: z.string(),
    formatted: z.string(),
    stats: z.object({
      operations: z.number(),
      fragments: z.number(),
      types: z.number().describe("Type definitions (schemas)"),
      fields: z.number().describe("Field selections"),
      maxDepth: z.number().describe("Deepest selection nesting"),
    }),
    warnings: z.array(z.string()),
  }),
  primary: "graphql",
  async run({ graphql: src, mode }) {
    if (!src.trim())
      throw new ToolError("empty_input", "Paste a GraphQL document.", {
        hint: "A query like { user(id: 1) { name } } or a schema like type User { id: ID! }.",
      });
    const { parse, print, stripIgnoredCharacters, visit, Kind } = await import("graphql");
    let doc: ReturnType<typeof parse>;
    try {
      doc = parse(src);
    } catch (e) {
      const g = e as GqlError;
      const loc = g.locations?.[0];
      throw new ToolError(
        "syntax_error",
        g.message.replace(/^Syntax Error: /, "Syntax error: ") + (loc ? ` (line ${loc.line}, column ${loc.column})` : ""),
        {
          ...(loc ? { line: loc.line, column: loc.column } : {}),
          hint: "Check for an unclosed { or (, a missing $ on a variable, or a stray comma after the last argument.",
        },
      );
    }
    const warnings: string[] = [];
    type Scope = { usedVars: Set<string>; spreads: Set<string> };
    const ops: (Scope & { name: string | undefined; definedVars: Set<string> })[] = [];
    const fragScopes = new Map<string, Scope>();
    const fragDefs = new Map<string, number>();
    const spreads = new Set<string>();
    let types = 0;
    let fields = 0;
    let maxDepth = 0;
    let depth = 0;
    let current: Scope | undefined;
    let inVarDef = false;
    visit(doc, {
      OperationDefinition: {
        enter(n) {
          const op = {
            name: n.name?.value,
            definedVars: new Set(n.variableDefinitions?.map((v) => v.variable.name.value)),
            usedVars: new Set<string>(),
            spreads: new Set<string>(),
          };
          ops.push(op);
          current = op;
        },
        leave() {
          current = undefined;
        },
      },
      FragmentDefinition: {
        enter(n) {
          fragDefs.set(n.name.value, (fragDefs.get(n.name.value) ?? 0) + 1);
          current = { usedVars: new Set(), spreads: new Set() };
          fragScopes.set(n.name.value, current);
        },
        leave() {
          current = undefined;
        },
      },
      FragmentSpread(n) {
        spreads.add(n.name.value);
        current?.spreads.add(n.name.value);
      },
      VariableDefinition: {
        enter() {
          inVarDef = true;
        },
        leave() {
          inVarDef = false;
        },
      },
      Variable(n) {
        if (!inVarDef) current?.usedVars.add(n.name.value);
      },
      Field() {
        fields++;
      },
      SelectionSet: {
        enter() {
          depth++;
          maxDepth = Math.max(maxDepth, depth);
        },
        leave() {
          depth--;
        },
      },
      enter(n) {
        if (
          (String(n.kind).endsWith("TypeDefinition") && n.kind !== Kind.OPERATION_TYPE_DEFINITION) ||
          n.kind === Kind.SCHEMA_DEFINITION ||
          String(n.kind).endsWith("TypeExtension")
        )
          types++;
      },
    });
    // A variable counts as used if it appears in the operation or any fragment it spreads (transitively).
    const varsUsedBy = (scope: Scope, seen = new Set<string>()): Set<string> => {
      const out = new Set(scope.usedVars);
      for (const f of scope.spreads) {
        const fs = fragScopes.get(f);
        if (fs && !seen.has(f)) for (const v of varsUsedBy(fs, seen.add(f))) out.add(v);
      }
      return out;
    };
    for (const op of ops) {
      const label = op.name ? `Operation ${op.name}` : "The anonymous operation";
      const used = varsUsedBy(op);
      for (const v of op.definedVars) if (!used.has(v)) warnings.push(`${label} declares $${v} but never uses it.`);
      for (const v of used) if (!op.definedVars.has(v)) warnings.push(`${label} uses $${v} without declaring it.`);
    }
    const anon = ops.filter((o) => !o.name).length;
    if (anon && ops.length > 1)
      warnings.push("A document with several operations must name every one of them (spec: Lone Anonymous Operation).");
    const names = ops.map((o) => o.name).filter(Boolean);
    for (const n of new Set(names))
      if (names.filter((x) => x === n).length > 1) warnings.push(`Operation name ${n} is used more than once.`);
    for (const [name, count] of fragDefs) {
      if (count > 1) warnings.push(`Fragment ${name} is defined ${count} times.`);
      if (!spreads.has(name)) warnings.push(`Fragment ${name} is never used (servers reject unused fragments).`);
    }
    for (const s of spreads) if (!fragDefs.has(s)) warnings.push(`...${s} is spread but not defined in this document.`);
    if (maxDepth > 7 && ops.length)
      warnings.push(`Selections nest ${maxDepth} levels deep; many servers cap query depth around 7–10.`);
    if (mode === "format" && /(^|\n)\s*#/.test(src))
      warnings.push("Comments (# …) are removed when formatting; descriptions in quotes are kept.");

    const formatted = mode === "minify" ? stripIgnoredCharacters(src) : print(doc);
    const parts = [
      ops.length && `${ops.length} operation${ops.length === 1 ? "" : "s"}`,
      fragDefs.size && `${fragDefs.size} fragment${fragDefs.size === 1 ? "" : "s"}`,
      types && `${types} type definition${types === 1 ? "" : "s"}`,
      ops.length && `depth ${maxDepth}`,
    ].filter(Boolean);
    return {
      summary: `${mode === "minify" ? `Minified to ${formatted.length} chars` : "Formatted"} · ${parts.join(" · ")}${warnings.length ? ` · ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}`,
      formatted,
      stats: { operations: ops.length, fragments: fragDefs.size, types, fields, maxDepth: ops.length ? maxDepth : 0 },
      warnings,
    };
  },
  examples: [
    {
      name: "Query with a fragment",
      input: {
        graphql:
          "query GetUser($id:ID!){user(id:$id){id ...Profile posts(first:5){edges{node{title}}}}} fragment Profile on User{name avatarUrl}",
      },
      expect: {
        summary: "Formatted · 1 operation · 1 fragment · depth 5",
        formatted:
          "query GetUser($id: ID!) {\n  user(id: $id) {\n    id\n    ...Profile\n    posts(first: 5) {\n      edges {\n        node {\n          title\n        }\n      }\n    }\n  }\n}\n\nfragment Profile on User {\n  name\n  avatarUrl\n}",
        stats: { operations: 1, fragments: 1, types: 0, fields: 8, maxDepth: 5 },
        warnings: [],
      },
    },
    {
      name: "Schema (SDL), minified",
      input: {
        graphql:
          'type User {\n  id: ID!\n  "Display name"\n  name: String\n  posts(first: Int = 10): [Post!]!\n}\n\ntype Post {\n  title: String!\n}',
        mode: "minify",
      },
      expect: (o: unknown) =>
        (o as { formatted: string }).formatted ===
        'type User{id:ID!"Display name" name:String posts(first:Int=10):[Post!]!}type Post{title:String!}',
    },
    {
      name: "Unused variable and missing fragment",
      input: { graphql: "query Feed($limit: Int, $after: String) { feed(limit: $limit) { ...Item } }" },
      expect: (o: unknown) => (o as { warnings: string[] }).warnings.length === 2,
    },
  ],
  related: ["json-formatter", "sql-formatter", "openapi-to-ts", "curl-converter"],
  seo: {
    title: "GraphQL Formatter — prettify, minify and check queries",
    description:
      "Format or minify GraphQL queries, mutations, fragments and schemas. Shows syntax errors with line and column, query depth, unused variables and fragments.",
    intro:
      "Paste a GraphQL query or schema to pretty-print it in the standard style or minify it for a request body. Syntax errors point to the exact line and column.",
    body: `## What this tool does

It parses your document with **graphql-js**, the reference implementation of the GraphQL specification, so anything it accepts is valid GraphQL syntax and every syntax error is reported exactly as servers like Apollo, Yoga and Hasura would report it, with a line and column.

- **Format** prints the document in the canonical style used by graphql-js: two-space indentation, one field per line, a space after colons, and blank lines between definitions. It's the same output as \`print(parse(doc))\`, so formatted queries match what most tooling generates.
- **Minify** removes every ignored token (whitespace, commas, comments) using \`stripIgnoredCharacters\`, the smallest valid form for GET query strings, persisted queries or logs.

Queries, mutations, subscriptions, fragments and schema definitions (SDL: \`type\`, \`input\`, \`enum\`, \`interface\`, \`union\`, \`scalar\`, \`directive\`, \`extend\`) are all supported.

## Checks

Without a schema, the tool can't know which fields exist, but it does catch document-level mistakes that servers reject:

- variables declared but never used, which the spec forbids;
- fragments spread but not defined, or defined but never used;
- several operations where one is anonymous, or two share a name;
- deep nesting: many APIs reject queries nested more than 7 to 10 levels to prevent expensive requests.

The stats show the number of operations, fragments, type definitions, field selections and the maximum depth.

## Comments and descriptions

GraphQL comments start with \`#\` and are ignored tokens, so formatting removes them; the tool warns when that happens. Descriptions written as strings (\`"..."\` or \`"""..."""\`) are part of the schema and are kept.

## Typical uses

Clean up a query copied from browser DevTools or a log, where it's often one long line with escaped newlines; review a schema change in a pull request after normalizing both versions; or shrink a query before putting it in a URL. Format and minify are lossless apart from comments, so formatting a minified query gives the same result as formatting the original.

## Privacy

Queries often include IDs, emails or tokens in arguments. Parsing and formatting happen in your browser; nothing is sent anywhere.`,
    faq: [
      {
        q: "Why did my comments disappear?",
        a: "Comments (#) are ignored tokens in GraphQL, so the standard printer drops them. Use descriptions in quotes for schema documentation; those are kept.",
      },
      {
        q: "Can it validate a query against my schema?",
        a: "Not yet. It checks syntax and document-level rules such as unused variables and undefined fragments; field-level validation needs the server's schema.",
      },
      {
        q: "When should I minify a GraphQL query?",
        a: "For GET requests where the query is in the URL, persisted-query hashes, or logs. Servers parse minified and formatted queries identically.",
      },
    ],
  },
  since: "2026-12-05",
});
