// Attachment limits shared by the client (ChatInput) and the server (/api/chat).

export const ACCEPTED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
] as const;

/** Max attachments per message. */
export const MAX_ATTACHMENTS = 5;

/**
 * Total raw size of all attachments in one message. Base64 inflates by ~4/3, so 3MB
 * stays under the 4.5MB request body limit of serverless hosts such as Vercel.
 */
export const MAX_TOTAL_SIZE = 3 * 1024 * 1024;

export function isAcceptedMimeType(type: string): boolean {
  return (ACCEPTED_MIME_TYPES as readonly string[]).includes(type);
}
