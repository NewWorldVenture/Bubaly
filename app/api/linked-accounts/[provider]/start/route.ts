import { NextRequest } from 'next/server';
import { startLinkedAccountOAuth } from '@/lib/linked-accounts/oauth';

// Starts linking a read-only Google or Microsoft account for the signed-in
// person: GET /api/linked-accounts/<provider>/start?calendar=1&email=1
export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  return startLinkedAccountOAuth(req, provider);
}
