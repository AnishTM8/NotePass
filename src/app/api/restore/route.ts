import { NextRequest } from "next/server";
import { handleArchiveState } from "@/lib/archive";

export async function POST(req: NextRequest) {
  return handleArchiveState(req, false);
}
