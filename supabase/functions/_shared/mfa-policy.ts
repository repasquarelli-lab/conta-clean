/**
 * Evaluate assurance only AFTER a trusted Auth server has verified this exact
 * access token with getUser(token). This helper does not verify JWT signatures.
 */
export function canGenerateRecoveryCodes(verifiedToken: string, verifiedUserId: string): boolean {
  try {
    const parts = verifiedToken.split(".");
    if (parts.length !== 3 || !verifiedUserId) return false;
    const base64 = parts[1].replaceAll("-", "+").replaceAll("_", "/");
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    if (!claims || typeof claims !== "object") return false;
    return "sub" in claims && claims.sub === verifiedUserId &&
      "role" in claims && claims.role === "authenticated" &&
      "aal" in claims && claims.aal === "aal2";
  } catch {
    return false;
  }
}
