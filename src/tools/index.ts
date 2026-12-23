import type { Mode } from "../config.ts";
import type { Dataset } from "../data.ts";
import { guestToolsAfter, guestToolsBefore } from "./guests.ts";
import type { ToolDefinition } from "./types.ts";
import { vendorToolsAfter, vendorToolsBefore } from "./vendors.ts";

export function buildTools(mode: Mode, dataset: Dataset): ToolDefinition[] {
  return mode === "before"
    ? [...guestToolsBefore(dataset), ...vendorToolsBefore(dataset)]
    : [...guestToolsAfter(dataset), ...vendorToolsAfter(dataset)];
}

export { ToolError } from "./types.ts";
export type { ToolArgs, ToolDefinition } from "./types.ts";
