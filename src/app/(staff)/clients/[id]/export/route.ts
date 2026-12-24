import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { exportClient } from "@/services/clients";

export async function GET(_: Request, { params }: RouteContext<"/clients/[id]/export">) {
  const owner = await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const data = id.success ? await exportClient(owner, id.data, new Date()) : null;
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="client-data.json"',
      "cache-control": "no-store",
    },
  });
}
