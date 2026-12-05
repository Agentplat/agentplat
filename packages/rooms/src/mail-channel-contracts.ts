import type { RoomActorAccess } from "./actor-conversations.js";

export interface MailAgentAccess extends RoomActorAccess {
  readonly agentId: string;
}

export interface MailTopicAccess extends MailAgentAccess {
  readonly topicId: string;
}

export interface Mailbox {
  readonly address: string;
  readonly ownerAddress: string;
  readonly access: MailAgentAccess;
}

export interface MailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly base64: string;
}

export interface MailContent {
  readonly text: string;
  readonly attachments?: readonly MailAttachment[];
}

/** Only an authenticated inbound adapter may supply this envelope and its verdict. */
export interface InboundMail extends MailContent {
  readonly deliveryId: string;
  readonly envelopeRecipient: string;
  readonly from: string;
  readonly subject?: string;
  readonly senderVerdict: "verified" | "unverified";
  readonly contentVerdict: "clean" | "quarantine";
  readonly messageId?: string;
  readonly inReplyTo?: string;
  readonly references?: readonly string[];
  readonly receivedAt: string;
}

export interface OutboundMail extends MailContent {
  readonly from: string;
  readonly to: string;
  readonly subject: string;
  readonly messageId: string;
  readonly inReplyTo?: string;
  readonly references: readonly string[];
}

export interface MailReceipt {
  readonly deliveryId: string;
  /** Actual wire Message-ID when the provider replaces the application Message-ID. */
  readonly messageId?: string;
}

export interface MailTransport {
  /** Resolve only on provider acceptance. Repeated or concurrent sends with the same
   * key must reconcile uncertain acceptance and return the original receipt. */
  send(message: OutboundMail, idempotencyKey: string): Promise<MailReceipt>;
}

export interface MailSendInput extends MailContent {
  readonly requestId: string;
  readonly to: string;
  readonly subject: string;
  readonly purpose: string;
  /** Opaque ID of the received message being answered. */
  readonly replyTo?: string;
}

export type MailAuthority = "verified-owner" | "third-party" | "unverified";
export interface MailThreadEntry extends MailContent {
  readonly id: string;
  readonly channel: "chat" | "mail";
  readonly role: "owner" | "agent" | "third-party";
  readonly sentAt: string;
  readonly trust: "private-chat" | "agent" | "email-data";
  readonly messageId?: string;
  readonly inReplyTo?: string;
  readonly from?: string;
  readonly to?: string;
  readonly subject?: string;
  readonly purpose?: string;
}

export interface MailInboundEntry extends MailThreadEntry {
  readonly channel: "mail";
  readonly from: string;
  readonly authority: MailAuthority;
  /** Even verified-owner email needs confirmation in an authenticated surface. */
  readonly instructionAuthority: "confirmation-required" | "none";
}

export interface MailChannelOptions {
  readonly domain: string;
  /** Finite positive address space. Return a lowercase local part for each index. */
  readonly addresses: { readonly size: number; localPart(index: number): string };
  /** Host policy receives the actual normalized recipient and immutable send payload. */
  authorizeSend(access: MailTopicAccess, input: MailSendInput): Promise<boolean>;
  /** Trusted account-directory and agent ownership lookup. */
  ownerAddress(access: MailAgentAccess): Promise<string | undefined>;
  /** Host verifies authenticated actor access to the private topic on each call. */
  authorizeTopic(access: MailTopicAccess, action: "read" | "write"): Promise<boolean>;
  now?: () => Date;
}

/** A verified inbound message and its mailbox-scoped routing. */
export interface MailInboundRoute {
  readonly message: MailInboundEntry;
  readonly topicId?: string;
  readonly purpose?: string;
  readonly hasReferences: boolean;
}
