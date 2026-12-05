import type {
  InboundMail, MailAgentAccess, MailAuthority, Mailbox, MailChannelOptions, MailContent,
  MailInboundEntry, MailInboundRoute, MailReceipt, MailSendInput, MailThreadEntry, MailTopicAccess, MailTransport, OutboundMail,
} from "./mail-channel-contracts.js";
import { localMailOffset, mailContent, mailMessageId, normalizeMailAddress, validateMailKey } from "./mail-channel-content.js";
import type { MailChannelStore, MailChannelTransaction } from "./mail-channel-store.js";

export * from "./mail-channel-contracts.js";
export * from "./mail-channel-store.js";
export { LocalMailTransport } from "./mail-channel-local.js";

interface MailOutboxEntry {
  id: string;
  topicId: string;
  input: MailSendInput;
  envelope: OutboundMail;
  queuedAt: string;
  receipt?: MailReceipt;
  sentAt?: string;
}

type StoredInbound = MailInboundEntry & { references: string[] };
type InboundLink = { topicId: string; purpose?: string };
type InboxCandidate = { entry: StoredInbound; route: MailInboundRoute; parentId?: string };

function inboundRoute({ references, ...message }: StoredInbound, link?: InboundLink): MailInboundRoute {
  return { message, topicId: link?.topicId, purpose: link?.purpose, hasReferences: references.length > 0 };
}

function actionable(route: MailInboundRoute) {
  return Boolean(route.topicId) || (route.message.authority === "verified-owner" && !route.hasReferences);
}

const key = (...parts: string[]) => JSON.stringify(parts);
const agentKey = ({ tenantId, agentId }: MailAgentAccess) => key(tenantId, agentId);
const partition = (mailbox: Mailbox, name: string) => key(mailbox.address, name);

function sameAccess(first: MailAgentAccess, second: MailAgentAccess) {
  return first.tenantId === second.tenantId && first.roomId === second.roomId &&
    first.actorId === second.actorId && first.agentId === second.agentId;
}

function chronological(a: MailThreadEntry, b: MailThreadEntry) {
  return a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id);
}

function orderedReferences(input: InboundMail): string[] {
  if ((input.references?.length ?? 0) > 100) throw new Error("Too many mail references");
  return [...new Set([
    ...(input.inReplyTo ? [input.inReplyTo] : []),
    ...(input.references ?? []).slice().reverse(),
  ].map(mailMessageId))].filter(id => id !== input.messageId);
}

/** Only the host may construct accesses and pass provider-authenticated inbound envelopes. */
export class AgentMailChannel {
  private readonly domain: string;

  constructor(
    private readonly store: MailChannelStore,
    private readonly transport: MailTransport,
    private readonly options: MailChannelOptions,
  ) {
    if (!Number.isInteger(options.addresses.size) || options.addresses.size < 1 ||
        options.addresses.size > 2 ** 32) throw new Error("Invalid mail address pool");
    this.domain = normalizeMailAddress("agent@" + options.domain).slice(6);
  }

  private now() {
    return (this.options.now?.() ?? new Date()).toISOString();
  }

  async provision(access: MailAgentAccess): Promise<string> {
    const bound = {
      tenantId: validateMailKey(access.tenantId), agentId: validateMailKey(access.agentId),
      actorId: validateMailKey(access.actorId), roomId: validateMailKey(access.roomId),
    };
    const owner = await this.options.ownerAddress(bound);
    if (!owner) throw new Error("Mail agent access denied");
    const ownerAddress = normalizeMailAddress(owner);
    return this.store.transaction(records => {
      const existing = records.get<Mailbox>("agent", agentKey(bound));
      if (existing) {
        if (!sameAccess(bound, existing.access) || ownerAddress !== existing.ownerAddress) {
          throw new Error("Mail agent identity changed");
        }
        return existing.address;
      }
      const { size, localPart } = this.options.addresses;
      const start = localMailOffset(size);
      for (let step = 0; step < size; step++) {
        const address = normalizeMailAddress(localPart((start + step) % size) + "@" + this.domain);
        if (records.get<Mailbox>("address", address)) continue;
        const mailbox = { address, ownerAddress, access: bound };
        records.put("agent", agentKey(bound), mailbox);
        records.put("address", address, mailbox);
        return address;
      }
      throw new Error("Mail address pool exhausted");
    });
  }

  private async mailbox(access: MailTopicAccess, action: "read" | "write") {
    validateMailKey(access.topicId);
    if (!(await this.options.authorizeTopic(access, action))) throw new Error("Mail topic access denied");
    const owner = await this.options.ownerAddress(access);
    const mailbox = this.store.transaction(records => records.get<Mailbox>("agent", agentKey(access)));
    if (!mailbox || !sameAccess(access, mailbox.access) || !owner ||
        mailbox.ownerAddress !== normalizeMailAddress(owner)) {
      throw new Error("Mail agent access denied");
    }
    return mailbox;
  }

  async appendChat(access: MailTopicAccess, input: MailContent & { requestId: string; role: "owner" | "agent" }) {
    const bound = { ...access };
    const content = mailContent(input);
    const requestId = validateMailKey(input.requestId);
    const role = input.role;
    if (role !== "owner" && role !== "agent") throw new Error("Invalid chat role");
    const mailbox = await this.mailbox(bound, "write");
    const id = requestId;
    return this.store.transaction(records => {
      const journal = partition(mailbox, key("chat", bound.topicId));
      const existing = records.get<MailThreadEntry>(journal, id);
      const entry: MailThreadEntry = {
        id: key("chat", bound.topicId, id), channel: "chat", role, trust: "private-chat",
        sentAt: existing?.sentAt ?? this.now(), ...content,
      };
      if (existing && JSON.stringify(existing) !== JSON.stringify(entry)) {
        throw new Error("Chat request identifier reused");
      }
      if (!existing) records.put(journal, id, entry);
      return entry;
    });
  }

  async send(access: MailTopicAccess, input: MailSendInput, assertCurrent?: () => Promise<void>) {
    const bound = { ...access };
    const intent: MailSendInput = {
      requestId: validateMailKey(input.requestId), to: normalizeMailAddress(input.to),
      subject: validateMailKey(input.subject), purpose: validateMailKey(input.purpose),
      ...(input.replyTo ? { replyTo: validateMailKey(input.replyTo) } : {}),
      ...mailContent(input),
    };
    const mailbox = await this.mailbox(bound, "write");
    if (intent.to === mailbox.address) throw new Error("Self-addressed mail is prohibited");
    const id = key(bound.topicId, intent.requestId);
    const outbox = partition(mailbox, "outbox");
    const read = (records: MailChannelTransaction) => {
      const found = records.get<MailOutboxEntry>(outbox, id);
      if (found && JSON.stringify(found.input) !== JSON.stringify(intent)) {
        throw new Error("Mail request identifier reused");
      }
      return found;
    };
    const existing = this.store.transaction(read);
    if (existing?.receipt) return this.outgoingEntry(mailbox, existing);
    if (!(await this.options.authorizeSend(bound, structuredClone(intent)))) {
      throw new Error("Mail send denied");
    }

    const item = this.store.transaction<MailOutboxEntry>(records => {
      const prior = read(records);
      if (prior) return prior;
      // An RFC chain is scoped to one topic and correspondent even though the
      // private transcript can contain multiple channels and correspondents.
      const previous = records.list<MailOutboxEntry>(outbox)
        .filter(value => value.topicId === bound.topicId && value.input.to === intent.to && value.receipt)
        .sort((a, b) => b.sentAt!.localeCompare(a.sentAt!) || b.id.localeCompare(a.id))[0];
      const priorMessageId = previous?.receipt?.messageId ?? previous?.envelope.messageId;
      const references = priorMessageId && previous ? [...previous.envelope.references, priorMessageId] : [];
      let parent = priorMessageId;
      if (intent.replyTo) {
        const correlation = this.correlation(records, mailbox, intent.to);
        const inbound = correlation.received.find(entry => entry.id === intent.replyTo);
        if (!inbound || this.resolveEntry(inbound, correlation)?.topicId !== bound.topicId) {
          throw new Error("Mail reply target does not belong to this topic and recipient");
        }
        parent = inbound.messageId ?? parent;
        if (parent && !references.includes(parent)) references.push(parent);
      }
      const envelope: OutboundMail = {
        from: mailbox.address, to: intent.to, subject: intent.subject,
        ...mailContent(intent), messageId: "<" + globalThis.crypto.randomUUID() + "@" + this.domain + ">",
        ...(parent ? { inReplyTo: parent } : {}),
        references: [...new Set(references)].slice(-80),
      };
      const entry = { id, topicId: bound.topicId, input: intent, envelope, queuedAt: this.now() };
      records.put(outbox, id, entry);
      return entry;
    });
    if (item.receipt) return this.outgoingEntry(mailbox, item);
    await assertCurrent?.();
    // The transport must reconcile a lost acknowledgment using this stable key.
    const remote = await this.transport.send(structuredClone(item.envelope), item.envelope.messageId);
    const receipt: MailReceipt = {
      deliveryId: validateMailKey(remote.deliveryId),
      ...(remote.messageId ? { messageId: mailMessageId(remote.messageId) } : {}),
    };
    return this.store.transaction(records => {
      const current = read(records);
      if (!current) throw new Error("Mail outbox entry missing");
      if (current.receipt) {
        if (JSON.stringify(receipt) !== JSON.stringify(current.receipt)) {
          throw new Error("Mail transport returned inconsistent receipts");
        }
        return this.outgoingEntry(mailbox, current);
      }
      const sent = { ...current, receipt, sentAt: this.now() };
      records.put(outbox, id, sent);
      return this.outgoingEntry(mailbox, sent);
    });
  }

  private outgoingEntry(mailbox: Mailbox, item: MailOutboxEntry): MailThreadEntry {
    return {
      id: key("out", mailbox.address, item.id), channel: "mail", role: "agent", trust: "agent",
      sentAt: item.sentAt!, messageId: item.receipt?.messageId ?? item.envelope.messageId,
      from: mailbox.address, to: item.envelope.to, subject: item.envelope.subject,
      ...(item.envelope.inReplyTo ? { inReplyTo: item.envelope.inReplyTo } : {}),
      purpose: item.input.purpose, ...mailContent(item.envelope),
    };
  }

  /** Trusted inbound routing only. Never expose the address directory to callers. */
  lookupRecipient(envelopeRecipient: string): MailAgentAccess | undefined {
    const recipient = normalizeMailAddress(envelopeRecipient);
    return this.store.transaction(records => records.get<Mailbox>("address", recipient)?.access);
  }

  acceptInbound(input: InboundMail): { status: "accepted" | "unknown-recipient" | "duplicate" | "quarantined"; entryId?: string } {
    const recipient = normalizeMailAddress(input.envelopeRecipient);
    const deliveryId = validateMailKey(input.deliveryId);
    const from = normalizeMailAddress(input.from);
    return this.store.transaction(records => {
      const mailbox = records.get<Mailbox>("address", recipient);
      if (!mailbox) return { status: "unknown-recipient" };
      const deliveries = partition(mailbox, "deliveries");
      const previousDelivery = records.get<{ entryId?: string }>(deliveries, deliveryId);
      if (previousDelivery) return { status: "duplicate", entryId: previousDelivery.entryId };
      if (input.senderVerdict !== "verified" || input.contentVerdict !== "clean") {
        records.put(deliveries, deliveryId, { status: "quarantined", from });
        return { status: "quarantined" };
      }
      const messageId = input.messageId === undefined ? undefined : mailMessageId(input.messageId);
      const dedup = messageId ? key("rfc", from, messageId) : key("delivery", deliveryId);
      const inbox = partition(mailbox, "inbox");
      const previous = records.get<StoredInbound>(inbox, dedup);
      if (previous) {
        records.put(deliveries, deliveryId, { status: "duplicate", entryId: previous.id });
        return { status: "duplicate", entryId: previous.id };
      }
      const authority: MailAuthority = from === mailbox.ownerAddress ? "verified-owner" : "third-party";
      const entry: StoredInbound = {
        id: globalThis.crypto.randomUUID(), channel: "mail", trust: "email-data", from, to: recipient, authority,
        ...(input.subject ? { subject: validateMailKey(input.subject) } : {}),
        role: authority === "verified-owner" ? "owner" : "third-party",
        instructionAuthority: authority === "verified-owner" ? "confirmation-required" : "none",
        sentAt: new Date(input.receivedAt).toISOString(), messageId,
        inReplyTo: input.inReplyTo ? mailMessageId(input.inReplyTo) : undefined,
        references: orderedReferences(input), ...mailContent(input),
      };
      records.put(inbox, dedup, entry);
      records.put(deliveries, deliveryId, { status: "accepted", entryId: entry.id });
      return { status: "accepted", entryId: entry.id };
    });
  }

  /** Private chat and mail to/from the owner. Third-party material has a separate reader. */
  async privateThread(access: MailTopicAccess): Promise<MailThreadEntry[]> {
    const bound = { ...access };
    const mailbox = await this.mailbox(bound, "read");
    return this.store.transaction(records => {
      const chat = records.list<MailThreadEntry>(partition(mailbox, key("chat", bound.topicId)));
      const { inbound, outbound } = this.project(records, mailbox, bound.topicId, mailbox.ownerAddress);
      return [...chat, ...inbound, ...outbound].sort(chronological);
    });
  }

  async correspondence(access: MailTopicAccess, correspondent: string) {
    const bound = { ...access };
    const to = normalizeMailAddress(correspondent);
    const mailbox = await this.mailbox(bound, "read");
    if (to === mailbox.ownerAddress) throw new Error("Expected a third-party correspondent");
    return this.store.transaction(records => this.project(records, mailbox, bound.topicId, to));
  }

  async ownerReplies(access: MailTopicAccess) {
    const bound = { ...access };
    const mailbox = await this.mailbox(bound, "read");
    return this.store.transaction(records =>
      this.project(records, mailbox, bound.topicId, mailbox.ownerAddress).inbound);
  }

  /** Read one clean delivery and its resolved topic from the authenticated owner's mailbox. */
  async inspectInbound(access: MailTopicAccess, entryId: string) {
    const mailbox = await this.mailbox({ ...access }, "read");
    return this.store.transaction(records => {
      const entry = records.list<StoredInbound>(partition(mailbox, "inbox")).find(item => item.id === entryId);
      if (!entry) return undefined;
      return inboundRoute(entry, this.resolveEntry(entry, this.correlation(records, mailbox, entry.from)));
    });
  }

  /** Recover actionable inbound mail until the host acknowledges successful handling.
   * This is an at-least-once reader. Use the stable message ID for idempotent effects. */
  async pendingInbound(access: MailTopicAccess, limit = 100): Promise<MailInboundRoute[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error("Invalid mail batch size");
    const mailbox = await this.mailbox({ ...access }, "read");
    return this.store.transaction(records => {
      const inbox = records.list<StoredInbound>(partition(mailbox, "inbox"));
      const outbox = records.list<MailOutboxEntry>(partition(mailbox, "outbox"));
      const filed = records.list<InboundLink & { id: string }>(partition(mailbox, "filing"));
      const completed = partition(mailbox, "inbound-complete");
      const bySender = new Map<string, ReturnType<typeof this.correlate>>();
      const candidates = new Map<string, InboxCandidate>();
      for (const entry of inbox.sort(chronological)) {
        if (records.get(completed, entry.id)) continue;
        let correlation = bySender.get(entry.from);
        if (!correlation) {
          correlation = this.correlate(inbox, outbox, filed, entry.from);
          bySender.set(entry.from, correlation);
        }
        const route = inboundRoute(entry, this.resolveEntry(entry, correlation));
        if (!actionable(route)) continue;
        const direct = entry.references[0];
        const parent = direct && !correlation.filed.has(entry.id) ? correlation.byMessageId.get(direct) : undefined;
        candidates.set(entry.id, { entry, route, parentId: parent?.id });
      }

      // Arrival timestamps can put a child ahead of its parent. Dispatch the parent first.
      const children = new Map<string, InboxCandidate[]>();
      const ready: InboxCandidate[] = [];
      for (const candidate of candidates.values()) {
        const { parentId } = candidate;
        if (!parentId || !candidates.has(parentId)) {
          ready.push(candidate);
          continue;
        }
        const siblings = children.get(parentId);
        if (siblings) siblings.push(candidate);
        else children.set(parentId, [candidate]);
      }
      const batch: MailInboundRoute[] = [];
      for (const candidate of ready) {
        batch.push(candidate.route);
        if (batch.length === limit) break;
        ready.push(...(children.get(candidate.entry.id) ?? []));
      }
      return batch;
    });
  }

  /** Persist acknowledgement only after the host's idempotent handling succeeds. */
  async completeInbound(access: MailTopicAccess, entryId: string): Promise<void> {
    const mailbox = await this.mailbox({ ...access }, "write");
    return this.store.transaction(records => {
      const completed = partition(mailbox, "inbound-complete");
      if (records.get(completed, entryId)) return;
      const entry = records.list<StoredInbound>(partition(mailbox, "inbox")).find(item => item.id === entryId);
      if (!entry) throw new Error("Mail entry not found");
      const route = inboundRoute(entry, this.resolveEntry(entry, this.correlation(records, mailbox, entry.from)));
      if (!actionable(route)) throw new Error("Mail entry is awaiting correlation");
      records.put(completed, entryId, { completedAt: this.now() });
    });
  }

  /** Unfiled clean mail is visible only in the mailbox review surface. */
  async reviewInbox(access: MailTopicAccess) {
    const mailbox = await this.mailbox({ ...access }, "read");
    return this.store.transaction(records => {
      const inbox = records.list<StoredInbound>(partition(mailbox, "inbox"));
      const bySender = new Map<string, ReturnType<typeof this.correlation>>();
      return inbox.filter(entry => {
        let correlation = bySender.get(entry.from);
        if (!correlation) {
          correlation = this.correlation(records, mailbox, entry.from);
          bySender.set(entry.from, correlation);
        }
        return !this.resolveEntry(entry, correlation);
      }).map(({ references: _references, ...entry }) => entry).sort(chronological);
    });
  }

  /** An authenticated owner can file a clean unsolicited message into an existing topic. */
  async fileInbound(access: MailTopicAccess, entryId: string) {
    const bound = { ...access };
    const mailbox = await this.mailbox(bound, "write");
    return this.store.transaction(records => {
      const entry = records.list<StoredInbound>(partition(mailbox, "inbox")).find(item => item.id === entryId);
      if (!entry) throw new Error("Mail entry not found");
      const existing = this.resolveEntry(entry, this.correlation(records, mailbox, entry.from));
      if (existing?.topicId === bound.topicId) return;
      if (existing) throw new Error("Mail entry belongs to another topic");
      records.put(partition(mailbox, "filing"), entry.id, { id: entry.id, topicId: bound.topicId });
    });
  }

  private project(records: MailChannelTransaction, mailbox: Mailbox, topicId: string, correspondent: string) {
    const correlation = this.correlation(records, mailbox, correspondent);
    const inbound: MailInboundEntry[] = [];
    for (const entry of correlation.received) {
      const anchor = this.resolveEntry(entry, correlation);
      if (anchor?.topicId !== topicId) continue;
      const { references: _references, ...projected } = entry;
      inbound.push({ ...projected, purpose: anchor.purpose });
    }
    const outbound = correlation.sent.filter(entry => entry.topicId === topicId)
      .map(entry => this.outgoingEntry(mailbox, entry));
    return { inbound: inbound.sort(chronological), outbound: outbound.sort(chronological) };
  }

  private correlation(records: MailChannelTransaction, mailbox: Mailbox, correspondent: string) {
    return this.correlate(
      records.list<StoredInbound>(partition(mailbox, "inbox")),
      records.list<MailOutboxEntry>(partition(mailbox, "outbox")),
      records.list<InboundLink & { id: string }>(partition(mailbox, "filing")),
      correspondent,
    );
  }

  private correlate(inbox: StoredInbound[], outbox: MailOutboxEntry[],
    filed: (InboundLink & { id: string })[], correspondent: string) {
    const sent = outbox.filter(entry => entry.input.to === correspondent && entry.receipt);
    const received = inbox.filter(entry => entry.from === correspondent);
    const anchors = new Map<string, MailOutboxEntry>();
    const ambiguous = new Set<string>();
    for (const entry of sent) {
      for (const messageId of [entry.envelope.messageId, entry.receipt?.messageId]) {
        if (!messageId) continue;
        const previous = anchors.get(messageId);
        if (previous && previous.id !== entry.id) ambiguous.add(messageId);
        anchors.set(messageId, entry);
      }
    }
    const byMessageId = new Map(received.filter(entry => entry.messageId).map(entry => [entry.messageId!, entry]));
    return { sent, received, anchors, ambiguous, byMessageId, filed: new Map(filed.map(entry => [entry.id, entry])) };
  }

  private resolveEntry(entry: StoredInbound, correlation: ReturnType<AgentMailChannel["correlation"]>): InboundLink | undefined {
    const { anchors, ambiguous, byMessageId, filed } = correlation;
    const explicit = filed.get(entry.id);
    if (explicit) return explicit;
    const pending = [...entry.references].reverse();
    const seen = new Set<string>();
    let selected: InboundLink | undefined;
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      if (seen.size >= 500 || ambiguous.has(id)) return undefined;
      seen.add(id);
      const outgoing = anchors.get(id);
      const parent = byMessageId.get(id);
      if (!outgoing && !parent && id === entry.inReplyTo) return undefined;
      if (parent?.inReplyTo && !anchors.has(parent.inReplyTo) &&
          !byMessageId.has(parent.inReplyTo) && !filed.has(parent.id)) return undefined;
      const manual = parent && filed.get(parent.id);
      const anchor = outgoing ? { topicId: outgoing.topicId, purpose: outgoing.input.purpose } : manual;
      if (selected && anchor && selected.topicId !== anchor.topicId) return undefined;
      selected ??= anchor;
      if (parent && !manual) pending.push(...[...parent.references].reverse());
    }
    return selected;
  }
}
