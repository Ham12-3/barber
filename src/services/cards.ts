import "server-only";
import type { TransactionSql } from "postgres";
import type { Card } from "@/core/chat";
import { linkForProposal, parseDetails, type Action } from "./proposals";

/**
 * What is saved with a message. Cards point at a proposal and are filled in
 * from the database when read, so no private link is ever stored.
 */
export type SavedCard =
  | { kind: "proposal" | "done"; proposalId: string }
  | { kind: "code" }
  | { kind: "form" };

/** Turns saved cards into what the client sees, with the facts as they were agreed. */
export async function cardFiller(tx: TransactionSql, shopId: string, cards: SavedCard[]): Promise<(card: SavedCard) => Card[]> {
  const ids = cards.flatMap((card) => ("proposalId" in card ? [card.proposalId] : []));
  const proposals = ids.length > 0 ? await tx<{ id: string; action: Action; details: unknown }[]>`
    select id, action, details from app.booking_proposals where id in ${tx(ids)}` : [];
  const byId = new Map(proposals.map((row) => [row.id, { ...row, details: parseDetails(row.details) }]));
  return (card) => {
    if (!("proposalId" in card)) return [card];
    const proposal = byId.get(card.proposalId);
    if (!proposal) return [];
    const { action, details: { appointment, was, name } } = proposal;
    return card.kind === "proposal"
      ? [{ kind: "proposal", action, appointment, was, name }]
      : [{ kind: "done", action, appointment, link: linkForProposal(shopId, proposal) }];
  };
}
