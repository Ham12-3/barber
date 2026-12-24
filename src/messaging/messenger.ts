export type OutgoingEmail = {
  shopId: string;
  channel: "email";
  /** The name the email comes from. The address is always our own. */
  sender: string;
  to: string;
  subject: string;
  body: string;
  /** The same message always has the same key, so a retry can't send it twice. */
  key: string;
  /** For marketing. Lets an email app show its own unsubscribe button. */
  unsubscribeUrl?: string;
};

/** Every email to a client or owner goes through one of these. */
export type Messenger = {
  /** Throws if the provider did not accept it. Returns the provider's own id. */
  send(message: OutgoingEmail): Promise<string>;
};

/**
 * Why a message did not go. Holds no message text, address or key.
 * - refused: it never will, so don't try again
 * - later: it definitely has not gone, and may work in a while
 * - unknown: it may or may not have gone
 */
export class SendError extends Error {
  constructor(readonly outcome: "refused" | "later" | "unknown", readonly reason: string) {
    super(`The provider did not take the message: ${reason}`);
    this.name = "SendError";
  }
}
