export function isTemporaryLookupStatusError(error) {
  if (error.name === "AbortError") return false;
  return error.status == null || error.status === 429 || error.status >= 500;
}
