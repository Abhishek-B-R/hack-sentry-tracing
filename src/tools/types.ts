export type JsonPrimitiveType = "string" | "number" | "integer" | "boolean";

export interface PropertySchema {
  type: JsonPrimitiveType | "array";
  description?: string;
  enum?: readonly string[];
  items?: { type: JsonPrimitiveType; enum?: readonly string[] };
  minimum?: number;
  maximum?: number;
}

/** The subset of JSON Schema that tool parameters here need. */
export interface ParametersSchema {
  type: "object";
  properties: Record<string, PropertySchema>;
  required: readonly string[];
  additionalProperties: false;
}

export type ToolArgs = Record<string, unknown>;

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ParametersSchema;
  execute(args: ToolArgs): unknown | Promise<unknown>;
}

/**
 * An expected, model-facing tool failure. `code` is low-cardinality and becomes
 * `error.type` on the span; `message` is what the model reads.
 */
export class ToolError extends Error {
  override name = "ToolError";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
