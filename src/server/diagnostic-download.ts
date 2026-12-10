/**
 * Suggested attachment name for diagnostics downloads. The request's UTC second
 * (`YYYYMMDDTHHmmssZ`) is appended before the original extension.
 */
export function diagnosticAttachment(
  prefix: string,
  extension: string,
  at: Date,
) {
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return `attachment; filename="${prefix}-${stamp}.${extension}"`;
}
