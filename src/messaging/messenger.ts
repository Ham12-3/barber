export type OutgoingMessage = {
  shopId: string;
  channel: "email";
  to: string;
  subject: string;
  body: string;
};

/** Every message to a client or owner goes through one of these. */
export type Messenger = {
  /** Throws if the provider did not accept it. Returns the provider's own id. */
  send(message: OutgoingMessage): Promise<string>;
};
