import "server-only";
import { after } from "next/server";
import { catchUp } from "@/services/jobs";

/**
 * Sends the emails and offers a change has caused, once the reply has gone. The
 * scheduled job would do the same within a minute.
 */
export const workSoon = (shopId: string) => after(async () => { await catchUp(shopId, new Date()); });
