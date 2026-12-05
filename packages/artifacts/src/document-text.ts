export interface TextDocument {
  readonly content: string;
  readonly bom: boolean;
}

/** Decode inert UTF-8 document bytes. The caller must authorize access before reading the bytes. */
export function decodeTextDocument(
  filename: string,
  contentType: string,
  bytes: Uint8Array,
): TextDocument | undefined {
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  if (!mime.startsWith('text/') && mime !== 'application/json' && !mime.endsWith('+json') &&
      !/\.(?:txt|md|markdown|csv|json)$/i.test(filename)) return undefined;

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
  if (text.includes('\0')) return undefined;
  const bom = text.startsWith('\uFEFF');
  return { content: bom ? text.slice(1) : text, bom };
}
