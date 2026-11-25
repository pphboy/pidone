import { ApiError } from "./api";
import { translate, type Locale } from "./i18n";
import { errorMessages } from "./i18n/errors.messages";
import { runtimeMessages } from "./i18n/runtime.messages";
import { miscMessages } from "./i18n/misc.messages";

/** Unknown responses and third-party diagnostics are never guessed or discarded. */
export function presentError(locale: Locale, error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (error instanceof ApiError && !raw && (!error.code || !Object.hasOwn(errorMessages.zh, error.code))) return translate(locale, miscMessages, "requestFailed");
  if (!(error instanceof ApiError) || !error.code || !Object.hasOwn(errorMessages.zh, error.code)) return raw;
  const description = translate(locale, errorMessages, error.code as keyof typeof errorMessages.zh);
  return raw && raw !== description ? `${description}\n${raw}` : description;
}

export function presentRuntimeFact(locale: Locale, value: string): string {
  return Object.hasOwn(runtimeMessages.zh, value)
    ? translate(locale, runtimeMessages, value as keyof typeof runtimeMessages.zh)
    : value;
}
