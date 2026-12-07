import { createHash, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";

import { READER_DEVICE_COOKIE } from "@/lib/reader/profile";
import { hashDeviceId, isValidUuid, readerCookieOptions } from "@/server/reader/session";
import { allowRequest } from "@/server/security/rate-limit";
import { createClient } from "@/server/supabase/server";

type ViewRouteProps = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: ViewRouteProps) {
  const { id } = await params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ recorded: false }, { status: 400 });
  }

  const headerStore = await headers();
  const forwarded = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const address = forwarded || headerStore.get("x-real-ip") || "unknown";
  if (!allowRequest(`view:${address}`, 60, 60_000)) return NextResponse.json({ recorded: false }, { status: 429 });

  const cookieStore = await cookies();
  const existingDeviceId = cookieStore.get(READER_DEVICE_COOKIE)?.value;
  const deviceId = isValidUuid(existingDeviceId) ? existingDeviceId : randomUUID();
  const userAgent = headerStore.get("user-agent") ?? "unknown";
  const visitorHash = isValidUuid(existingDeviceId)
    ? hashDeviceId(existingDeviceId)
    : createHash("sha256").update(`${address}|${userAgent}`).digest("hex");

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_article_view", {
    p_article_id: id,
    p_visitor_hash: visitorHash,
  });
  const response = NextResponse.json({ recorded: !error }, { status: 202 });
  if (!isValidUuid(existingDeviceId)) {
    response.cookies.set(READER_DEVICE_COOKIE, deviceId, readerCookieOptions(true));
  }
  return response;
}
