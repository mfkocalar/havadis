import type { NextRequest } from "next/server";
import { briefResponse } from "@/lib/history/brief";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: RouteContext<"/brief/[day]">) {
  return briefResponse((await params).day, request.nextUrl.search, Date.now());
}
