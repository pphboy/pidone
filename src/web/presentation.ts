import { ApiError } from "./api";
import { translate, type Locale } from "./i18n";
import { errorMessages } from "./i18n/errors.messages";
export { presentRuntimeFact } from "./i18n/runtime.messages";
import { miscMessages } from "./i18n/misc.messages";

/** Unknown responses and third-party diagnostics are never guessed or discarded. */
export function presentError(locale: Locale, error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (error instanceof ApiError && !raw && (!error.code || !Object.hasOwn(errorMessages.zh, error.code))) return translate(locale, miscMessages, "requestFailed");
  if (!(error instanceof ApiError) || !error.code || !Object.hasOwn(errorMessages.zh, error.code)) return raw;
  const description = translate(locale, errorMessages, error.code as keyof typeof errorMessages.zh);
  if (error.code === "API_KEY_INVALID_SYNTAX" || error.code === "API_KEY_ENV_UNAVAILABLE") return description;
  return raw && raw !== description ? `${description}\n${raw}` : description;
}
