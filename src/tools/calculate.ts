import { ToolError } from "./types.ts";

type Token =
  | { kind: "number"; value: number }
  | { kind: "op"; value: "+" | "-" | "*" | "/" }
  | { kind: "paren"; value: "(" | ")" };

const MAX_EXPRESSION_LENGTH = 300;

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const char = expression[index];
    if (char === undefined) break;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^\d+(?:\.\d+)?|^\.\d+/.exec(expression.slice(index));
      if (!match) throw new ToolError("invalid_expression", `Malformed number at position ${index + 1}`);
      tokens.push({ kind: "number", value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if (char === "+" || char === "-" || char === "*" || char === "/") {
      tokens.push({ kind: "op", value: char });
      index += 1;
      continue;
    }
    if (char === "(" || char === ")") {
      tokens.push({ kind: "paren", value: char });
      index += 1;
      continue;
    }
    throw new ToolError(
      "invalid_expression",
      `Unexpected character "${char}" at position ${index + 1}. Use plain digits with + - * / and parentheses, ` +
        `no commas, currency signs or units (write 150000, not 1,50,000 or 1.5 lakh).`,
    );
  }
  return tokens;
}

/** Recursive-descent arithmetic. No eval, no identifiers, nothing but numbers and + - * / ( ). */
export function evaluateExpression(expression: string): number {
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new ToolError("invalid_expression", `Expression is longer than ${MAX_EXPRESSION_LENGTH} characters`);
  }
  const tokens = tokenize(expression);
  let position = 0;

  const peek = (): Token | undefined => tokens[position];
  const isOp = (token: Token | undefined, ...ops: string[]): boolean =>
    token !== undefined && token.kind === "op" && ops.includes(token.value);

  const parseFactor = (): number => {
    const token = peek();
    if (!token) throw new ToolError("invalid_expression", "Expression ended unexpectedly");
    position += 1;
    if (token.kind === "number") return token.value;
    if (token.kind === "op" && token.value === "-") return -parseFactor();
    if (token.kind === "op" && token.value === "+") return parseFactor();
    if (token.kind === "paren" && token.value === "(") {
      const value = parseSum();
      const closing = peek();
      if (!closing || closing.kind !== "paren" || closing.value !== ")") {
        throw new ToolError("invalid_expression", "Missing closing parenthesis");
      }
      position += 1;
      return value;
    }
    throw new ToolError("invalid_expression", `Unexpected "${token.value}" in expression`);
  };

  const parseProduct = (): number => {
    let value = parseFactor();
    while (isOp(peek(), "*", "/")) {
      const op = peek();
      position += 1;
      const right = parseFactor();
      if (op?.value === "/") {
        if (right === 0) throw new ToolError("division_by_zero", "Division by zero");
        value /= right;
      } else {
        value *= right;
      }
    }
    return value;
  };

  function parseSum(): number {
    let value = parseProduct();
    while (isOp(peek(), "+", "-")) {
      const op = peek();
      position += 1;
      const right = parseProduct();
      value = op?.value === "-" ? value - right : value + right;
    }
    return value;
  }

  if (tokens.length === 0) throw new ToolError("invalid_expression", "Expression is empty");
  const result = parseSum();
  if (position < tokens.length) {
    throw new ToolError("invalid_expression", "Unexpected trailing input in expression");
  }
  if (!Number.isFinite(result)) throw new ToolError("invalid_expression", "Result is not a finite number");
  // Trim binary floating point noise such as 0.1 + 0.2.
  return Number(result.toFixed(6));
}
