// Vercel Function: /api/extract-patient
import { handleExtract } from "../server/extract-handler.mjs";

export const config = { maxDuration: 60 };

export function POST(request) {
  return handleExtract(request);
}
