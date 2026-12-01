/**
 * The bank email as inbound_email_body (doc 06 §3.3) returns it: its visible text only, never
 * HTML. text is null for a security notice (it can carry a password) and for emails processed
 * before the text was kept; the screen then says it is not available.
 */
export interface InboundEmailBody {
  from: string | null;
  subject: string | null;
  receivedAt: string | null;
  text: string | null;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

export function toInboundEmailBody(json: unknown): InboundEmailBody {
  const row = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  return {
    from: str(row.from),
    subject: str(row.subject),
    receivedAt: str(row.receivedAt),
    text: str(row.text),
  };
}
