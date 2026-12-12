import type { EmailParticipant, RawEmailEvent } from '../core/types';

/**
 * Provider-agnostic inbound mail payload accepted by parseInboundMail().
 *
 * Field mapping from real mail providers to canonical RawEmailEvent:
 * - IMAP IDLE (FETCH RFC822 / BODYSTRUCTURE):
 *     From         -> payload.From / payload.from       -> RawEmailEvent.from + participants[role='from']
 *     To           -> payload.To / payload.to           -> RawEmailEvent.to + participants[role='to']
 *     Subject      -> payload.Subject / payload.subject -> RawEmailEvent.subject
 *     Date         -> payload.Date / payload.date       -> RawEmailEvent.sent_at (epoch ms)
 *     Message-ID   -> payload['Message-ID'] / messageId -> RawEmailEvent.id
 *     In-Reply-To  -> payload['In-Reply-To'] / inReplyTo -> RawEmailEvent.thread_id (falls back to Message-ID)
 *     body (plain) -> payload.body / payload.text       -> RawEmailEvent.body
 * - Gmail Push (Pub/Sub history -> users.messages.get):
 *     Extract From, To, Subject, Date, Message-ID, In-Reply-To from payload.headers[]
 *     and decode the text/plain MIME part into body; threadId maps to RawEmailEvent.thread_id.
 * - Microsoft Graph Webhook (changeNotification -> /me/messages/{id}):
 *     sender.emailAddress.address -> from, toRecipients[].emailAddress.address -> to,
 *     subject -> subject, receivedDateTime -> sent_at, internetMessageId -> id,
 *     conversationId -> thread_id, body.content (stripped to plain text) -> body.
 */
export interface InboundMailPayload {
  From?: string;
  from?: string;
  To?: string | string[];
  to?: string | string[];
  Subject?: string;
  subject?: string;
  Date?: string | number;
  date?: string | number;
  'Message-ID'?: string;
  messageId?: string;
  id?: string;
  'In-Reply-To'?: string;
  inReplyTo?: string;
  threadId?: string;
  thread_id?: string;
  body?: string;
  text?: string;
  fromArea?: string;
  toArea?: string;
  sentHoursAgo?: number;
  source?: 'files' | 'api';
}

const AREA_PATTERNS: Array<{ pattern: RegExp; area: string; defaultAddress: string }> = [
  { pattern: /nursing/i, area: 'Nursing', defaultAddress: 'nursing.station@synthetic-hospital.example' },
  { pattern: /pharmacy/i, area: 'Pharmacy', defaultAddress: 'pharmacy@synthetic-hospital.example' },
  { pattern: /attending|physician|doctor|md\b/i, area: 'Attending Physician', defaultAddress: 'attending.md@synthetic-hospital.example' },
  { pattern: /supply/i, area: 'Supply Chain', defaultAddress: 'supply.chain@synthetic-hospital.example' },
  { pattern: /admission/i, area: 'Admission', defaultAddress: 'admission@synthetic-hospital.example' },
  { pattern: /quality/i, area: 'Quality', defaultAddress: 'quality.audit@synthetic-hospital.example' },
  { pattern: /authority|approval|agency/i, area: 'Health Authority', defaultAddress: 'approvals@health-authority.example' },
];

function areaToAddress(area: string): string {
  const matched = AREA_PATTERNS.find((entry) => entry.area.toLowerCase() === area.trim().toLowerCase());
  if (matched) return matched.defaultAddress;
  return `${area.toLowerCase().replace(/\s+/g, '.')}@synthetic-hospital.example`;
}

function inferAreaFromAddress(address: string, fallbackArea: string): string {
  const matched = AREA_PATTERNS.find((entry) => entry.pattern.test(address));
  return matched ? matched.area : fallbackArea;
}

function normalizeAddressList(raw: string | string[] | undefined, fallbackArea: string): string[] {
  if (Array.isArray(raw)) {
    const cleaned = raw.map((item) => item.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : [areaToAddress(fallbackArea)];
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [areaToAddress(fallbackArea)];
}

function parseTimestampMs(payload: InboundMailPayload, referenceNowMs: number): number {
  if (typeof payload.sentHoursAgo === 'number' && Number.isFinite(payload.sentHoursAgo)) {
    return referenceNowMs - payload.sentHoursAgo * 3600000;
  }
  const rawDate = payload.Date ?? payload.date;
  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    return rawDate;
  }
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const parsed = Date.parse(rawDate);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return referenceNowMs;
}

/**
 * Converts a raw inbound email payload (IMAP IDLE, Gmail push, MS Graph webhook,
 * or sandbox submission) into a canonical RawEmailEvent.
 */
export function parseInboundMail(
  payload: InboundMailPayload,
  referenceNowMs: number = Date.now()
): RawEmailEvent {
  const fromAreaHint = payload.fromArea?.trim() || 'Nursing';
  const toAreaHint = payload.toArea?.trim() || 'Pharmacy';

  const fromRaw = (payload.From ?? payload.from ?? '').trim();
  const fromAddress = fromRaw || areaToAddress(fromAreaHint);
  const toAddresses = normalizeAddressList(payload.To ?? payload.to, toAreaHint);

  const messageId = (
    payload['Message-ID'] ??
    payload.messageId ??
    payload.id ??
    `INBOUND-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  ).trim();

  const threadId = (
    payload['In-Reply-To'] ??
    payload.inReplyTo ??
    payload.threadId ??
    payload.thread_id ??
    messageId
  ).trim();

  const subject = (payload.Subject ?? payload.subject ?? '').trim();
  const body = (payload.body ?? payload.text ?? '').trim();
  const sentAt = parseTimestampMs(payload, referenceNowMs);

  const participants: EmailParticipant[] = [
    {
      address: fromAddress,
      area: payload.fromArea?.trim() || inferAreaFromAddress(fromAddress, fromAreaHint),
      role: 'from',
    },
    ...toAddresses.map((address) => ({
      address,
      area: payload.toArea?.trim() || inferAreaFromAddress(address, toAreaHint),
      role: 'to' as const,
    })),
  ];

  return {
    source: payload.source ?? 'api',
    id: messageId,
    thread_id: threadId,
    sent_at: sentAt,
    from: fromAddress,
    to: toAddresses,
    subject,
    body,
    participants,
  };
}
