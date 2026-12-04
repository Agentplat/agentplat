import type { InboundMail, MailReceipt, MailTransport, OutboundMail } from "./mail-channel-contracts.js";

import type { MailChannelStore } from "./mail-channel-store.js";

type Delivery = { message: OutboundMail; receipt: MailReceipt };
const partition = "local-mail-transport";

export class LocalMailTransport implements MailTransport {
  private readonly deliveries = new Map<string, Delivery>();

  constructor(private readonly store?: MailChannelStore) {}

  async send(message: OutboundMail, idempotencyKey: string): Promise<MailReceipt> {
    if (this.store) {
      return this.store.transaction(records => this.accept(
        message, records.get<Delivery>(partition, idempotencyKey),
        delivery => records.put(partition, idempotencyKey, delivery),
      ));
    }
    return this.accept(message, this.deliveries.get(idempotencyKey),
      delivery => this.deliveries.set(idempotencyKey, delivery));
  }

  private accept(message: OutboundMail, previous: Delivery | undefined, save: (delivery: Delivery) => void) {
    if (previous) {
      if (JSON.stringify(previous.message) !== JSON.stringify(message)) {
        throw new Error("Local mail key reused");
      }
      return structuredClone(previous.receipt);
    }
    const receipt = { deliveryId: globalThis.crypto.randomUUID(), messageId: message.messageId };
    save(structuredClone({ message, receipt }));
    return receipt;
  }

  delivered(to?: string) {
    const deliveries = this.store?.transaction(records => records.list<Delivery>(partition)) ?? [...this.deliveries.values()];
    return deliveries.filter(({ message }) => !to || message.to === to)
      .map(entry => structuredClone(entry));
  }

  /** Synthetic adapter. Use exclusively with fictitious addresses and a local transport. */
  reply(message: OutboundMail, text: string, overrides: Partial<InboundMail> = {}): InboundMail {
    return {
      deliveryId: globalThis.crypto.randomUUID(), from: message.to, envelopeRecipient: message.from,
      senderVerdict: "verified", contentVerdict: "clean", text, subject: message.subject,
      receivedAt: new Date().toISOString(), inReplyTo: message.messageId,
      references: [...message.references, message.messageId],
      messageId: "<" + globalThis.crypto.randomUUID() + "@mail.example.test>", ...overrides,
    };
  }
}
