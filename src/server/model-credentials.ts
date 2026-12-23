import { AppError } from "./store.js";

const envReference = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
// Reject expansion markers (including the SDK's escapes and command prefix),
// not arbitrary punctuation in plain keys.
const unsupportedKeySyntax = /(?:^!|`|\$[A-Za-z_0-9{([@$!*?#-])/;

function parseManagedKey(input: string): { literal: string } | { variable: string } | undefined {
  const key = input.trim();
  const variable = envReference.exec(key)?.[1];
  if (variable) return { variable };
  if (key && !unsupportedKeySyntax.test(key)) return { literal: key };
}

function environmentKey(name: string) {
  const value = Object.hasOwn(process.env, name) ? process.env[name] : undefined;
  return value?.trim() ? value : undefined;
}

const invalidKey = () => new AppError(400, "API_KEY_INVALID_SYNTAX", "API Key 格式无效，请填写普通 Key 或完整的环境变量引用（如 ${OPENAI_API_KEY}）");

export function validateManagedKey(input: string) {
  if (!parseManagedKey(input)) throw invalidKey();
}

export function resolveManagedKey(input: string) {
  const key = parseManagedKey(input);
  if (!key) throw invalidKey();
  if ("literal" in key) return key.literal;
  const value = environmentKey(key.variable);
  if (value === undefined)
    throw new AppError(400, "API_KEY_ENV_UNAVAILABLE", "API Key 对应的变量未设置或为空，请在启动 PiDone 的环境中设为非空，再重启 PiDone");
  return value;
}

/** Raw stored/input representation plus any available resolved value. This is
 * best-effort only, for protecting earlier credentials and read-only exports. */
export function managedKeyMatches(input: string | undefined) {
  if (input === undefined) return [];
  const key = parseManagedKey(input);
  const value = key && "variable" in key ? environmentKey(key.variable) : undefined;
  return value === undefined ? [input] : [input, value, value.trim()];
}

export const isManagedKeyError = (error: unknown): error is AppError => error instanceof AppError &&
  (error.code === "API_KEY_INVALID_SYNTAX" || error.code === "API_KEY_ENV_UNAVAILABLE");

// Match complete literal values within one operation. A replacement must never
// become input for another match, even when two keys share a prefix.
export function credentialFilter(values: readonly string[]) {
  const keys = [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  function contains(value: string | Buffer) {
    return keys.some(key => value.includes(key));
  }
  function redact(text: string) {
    if (keys.length === 1) return text.replaceAll(keys[0]!, "[REDACTED]");
    if (!contains(text)) return text;
    let output = "", start = 0;
    for (let offset = 0; offset < text.length; offset++) {
      const match = keys.find(key => text.startsWith(key, offset));
      if (!match) continue;
      output += text.slice(start, offset) + "[REDACTED]";
      offset += match.length - 1;
      start = offset + 1;
    }
    return output + text.slice(start);
  }
  return { contains, redact };
}

// HTTP header handling can trim surrounding whitespace; SDK error messages can
// also embed a JSON-escaped copy of the authentication value.
export function diagnosticKeyForms(key: string) {
  return [key, key.trim()].flatMap(value => [value, JSON.stringify(value).slice(1, -1)]);
}

export const hasCredentialHeaders = (message: string) =>
  /\b(?:authorization|x-api-key|api[_-]?key|cookie)["']?\s*[:=]/i.test(message);

export function modelDiagnosticFilter(keys: (string | undefined)[]) {
  return credentialFilter(keys.flatMap(key => key ? diagnosticKeyForms(key) : []));
}

export function modelDiagnostic(message: string, ...keys: (string | undefined)[]) {
  // Do not reproduce dumps of request headers in a model error.
  return hasCredentialHeaders(message) ? "[REDACTED]" : modelDiagnosticFilter(keys).redact(message);
}
