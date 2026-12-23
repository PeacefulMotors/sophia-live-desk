/** Constant-time check of the TALOS service key. Refuses everything when SOPHIA_API_KEY is unset. */
export function serviceKeyValid(headers: Headers, key = process.env.SOPHIA_API_KEY): boolean {
  if (!key) return false;
  const got = headers.get("x-sophia-key") ?? "";
  if (got.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
