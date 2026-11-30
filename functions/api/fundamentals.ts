import { getFundamentals } from '../../api/fundamentals';

type PagesRequestContext = {
  request: Request;
};

/** Cloudflare Pages route: GET /api/fundamentals?ticker=AAPL */
export async function onRequestGet({ request }: PagesRequestContext): Promise<Response> {
  const ticker = new URL(request.url).searchParams.get('ticker')?.trim();
  if (!ticker) {
    return json({ error: 'A ticker query parameter is required.' }, 400);
  }

  try {
    const result = await getFundamentals(ticker);
    return json(result, 200, {
      'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
    });
  } catch (error: unknown) {
    const status = error instanceof TypeError ? 400 : 502;
    const message = error instanceof Error ? error.message : 'Market data is unavailable.';
    return json({ error: message }, status);
  }
}

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers
    }
  });
}
