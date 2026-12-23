import type { ParametersSchema, PropertySchema, ToolArgs } from "./types.ts";

function describeValue(value: unknown): string {
  const text = JSON.stringify(value);
  if (text === undefined) return String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function checkPrimitive(name: string, value: unknown, schema: { type: string; enum?: readonly string[] }): string | undefined {
  switch (schema.type) {
    case "string":
      if (typeof value !== "string") return `"${name}" must be a string, got ${describeValue(value)}`;
      if (schema.enum && !schema.enum.includes(value)) {
        return `"${name}" must be one of ${schema.enum.join(", ")}; got ${describeValue(value)}`;
      }
      return undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? undefined
        : `"${name}" must be a number, got ${describeValue(value)}`;
    case "integer":
      return typeof value === "number" && Number.isInteger(value)
        ? undefined
        : `"${name}" must be an integer, got ${describeValue(value)}`;
    case "boolean":
      return typeof value === "boolean" ? undefined : `"${name}" must be true or false, got ${describeValue(value)}`;
    default:
      return `"${name}" has an unsupported schema type "${schema.type}"`;
  }
}

function checkProperty(name: string, value: unknown, schema: PropertySchema): string | undefined {
  if (schema.type === "array") {
    if (!Array.isArray(value)) return `"${name}" must be an array, got ${describeValue(value)}`;
    const itemSchema = schema.items;
    if (!itemSchema) return undefined;
    for (const item of value) {
      const problem = checkPrimitive(`${name}[]`, item, itemSchema);
      if (problem) return problem;
    }
    return undefined;
  }
  const problem = checkPrimitive(name, value, schema);
  if (problem) return problem;
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `"${name}" must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `"${name}" must be at most ${schema.maximum}`;
  }
  return undefined;
}

/**
 * Returns a list of human-readable problems, empty when the arguments fit the
 * schema. Models are never trusted to follow the schema they were given.
 */
export function validateArgs(schema: ParametersSchema, args: ToolArgs): string[] {
  const problems: string[] = [];
  for (const key of schema.required) {
    if (args[key] === undefined || args[key] === null) problems.push(`missing required argument "${key}"`);
  }
  for (const [key, value] of Object.entries(args)) {
    // Own keys only: a model can send any name, including "constructor".
    const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (!property) {
      const known = Object.keys(schema.properties).join(", ") || "none";
      problems.push(`unknown argument "${key}" (allowed: ${known})`);
      continue;
    }
    if (value === undefined || value === null) continue;
    const problem = checkProperty(key, value, property);
    if (problem) problems.push(problem);
  }
  return problems;
}
