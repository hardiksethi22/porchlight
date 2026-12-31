const BASE64_TEXT_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Encodes a value for the `printf %s '<b64>' | base64 -d` idiom used to hand paths and file
 * contents to a remote shell. Base64 never contains a quote or shell metacharacter; the check
 * enforces that invariant at the point of use so a raw value can never reach a command line.
 */
export function toShellBase64(value: string): string {
  const encoded = Buffer.from(value, 'utf8').toString('base64');
  if (!BASE64_TEXT_RE.test(encoded)) {
    throw new Error('Refusing to build a remote command from a malformed argument');
  }
  return encoded;
}
