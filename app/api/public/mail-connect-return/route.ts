export const dynamic = 'force-dynamic'

/** Hands the mailbox connection result back to the iOS shell. */
export function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('mailbox') ?? ''
  const target = /^[0-9a-f-]{36}$/i.test(id) ? `bino://automation?mailbox=${id}` : 'bino://automation'
  return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } })
}
