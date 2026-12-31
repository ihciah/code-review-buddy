/** The part of JSON Schema that is checked. */
interface Schema {
  type?: string;
  enum?: readonly unknown[];
  minLength?: number;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  items?: Schema;
}

/** Tells the first place where a value does not match the schema. */
export function findProblem(value: unknown, schema: Schema, place = "answer"): string | undefined {
  if (schema.type && typeOf(value) !== schema.type) return `${place} is not of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${place} is ${JSON.stringify(value)}`;
  if (typeof value === "string" && value.length < (schema.minLength ?? 0))
    return `${place} is empty`;
  if (Array.isArray(value)) {
    const { items = {} } = schema;
    return first(value.map((item, i) => () => findProblem(item, items, `${place}[${i}]`)));
  }
  if (typeOf(value) !== "object") return undefined;
  const fields = value as Record<string, unknown>;
  const missing = schema.required?.find((name) => fields[name] === undefined);
  if (missing) return `${place}.${missing} is missing`;
  const known = Object.entries(schema.properties ?? {}).filter(([name]) => name in fields);
  return first(
    known.map(
      ([name, s]) =>
        () =>
          findProblem(fields[name], s, `${place}.${name}`),
    ),
  );
}

function first(checks: (() => string | undefined)[]): string | undefined {
  for (const check of checks) {
    const problem = check();
    if (problem) return problem;
  }
  return undefined;
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}
