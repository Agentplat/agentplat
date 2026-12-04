import type { MailAttachment, MailContent } from "./mail-channel-contracts.js";

export function normalizeMailAddress(value: string): string {
  if (typeof value !== "string" || value.length > 254 ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value)) {
    throw new Error("Expected a bare mail address");
  }
  // Domains are case insensitive. Preserve the local part for exact identity matching.
  const at = value.lastIndexOf("@");
  return value.slice(0, at) + value.slice(at).toLowerCase();
}

export function mailMessageId(value: string): string {
  if (typeof value !== "string" || value.length > 320 || !/^<[!-;=?-~]+>$/.test(value) ||
      !/^<[^<>@]+@[^<>@]+>$/.test(value)) {
    throw new Error("Invalid Message-ID");
  }
  return value;
}

export function validateMailKey(value: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 320 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Invalid mail record identifier");
  }
  return value;
}

export function mailContent(input: MailContent): { text: string; attachments: MailAttachment[] } {
  if (typeof input.text !== "string" || input.text.length > 200_000) {
    throw new Error("Invalid mail body");
  }
  const attachments = input.attachments ?? [];
  if (attachments.length > 12) throw new Error("Too many attachments");
  let encodedSize = 0;
  const files = attachments.map(({ filename, contentType, base64 }) => {
    if (typeof filename !== "string" || !filename.trim() || filename.length > 255 ||
        /[\/\\\x00-\x1f\x7f]/.test(filename) ||
        typeof contentType !== "string" || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(contentType) ||
        typeof base64 !== "string" || base64.length > 14_000_000 ||
        !/^(?:[a-z0-9+/]{4})*(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?$/i.test(base64)) {
      throw new Error("Invalid attachment");
    }
    encodedSize += base64.length;
    if (encodedSize > 14_000_000) throw new Error("Attachments exceed the accepted size");
    return { filename, contentType, base64 };
  });
  return { text: input.text, attachments: files };
}

export function localMailOffset(size: number): number {
  // Rejection sampling keeps every mailbox equally likely, including at first allocation.
  const range = 2 ** 32;
  const limit = range - range % size;
  const buffer = new Uint32Array(1);
  do {
    globalThis.crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % size;
}
