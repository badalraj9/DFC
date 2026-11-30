import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

type MiddlewareRequest = {
  url?: string;
  method?: string;
};

type MiddlewareResponse = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body: string): void;
};

function sendJson(
  response: MiddlewareResponse,
  statusCode: number,
  body: unknown,
  headers?: Record<string, string>
): void {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      response.setHeader(key, value);
    }
  }
  response.end(JSON.stringify(body));
}

const handleFundamentalsRequest: Connect.NextHandleFunction = async (req, res, next) => {
  const request = req as unknown as MiddlewareRequest;
  const response = res as unknown as MiddlewareResponse;

  const rawUrl = request.url ?? '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  if (parsed.pathname !== '/api/fundamentals') {
    next();
    return;
  }

  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'Method not allowed.' }, { Allow: 'GET' });
    return;
  }

  const ticker = parsed.searchParams.get('ticker')?.trim();
  if (!ticker) {
    sendJson(response, 400, { error: 'A ticker query parameter is required.' });
    return;
  }

  try {
    const { getFundamentals } = await import('./api/fundamentals.ts');
    const result = await getFundamentals(ticker);
    sendJson(response, 200, result, {
      'Cache-Control': 's-maxage=3600, stale-while-revalidate=86400'
    });
  } catch (error: unknown) {
    const status = error instanceof TypeError ? 400 : 502;
    const message = error instanceof Error ? error.message : 'Market data is unavailable.';
    sendJson(response, status, { error: message });
  }
};

const fundamentalsApiPlugin: Plugin = {
  name: 'fundamentals-api',
  configureServer(server) {
    server.middlewares.use(handleFundamentalsRequest);
  },
  configurePreviewServer(server) {
    server.middlewares.use(handleFundamentalsRequest);
  }
};

const nodeEnvironment = Reflect.get(globalThis, 'process') as {
  env?: Record<string, string | undefined>;
} | undefined;
const repositoryName = nodeEnvironment?.env?.GITHUB_REPOSITORY?.split('/')[1];
const githubPagesBase = nodeEnvironment?.env?.GITHUB_ACTIONS === 'true' && repositoryName
  ? `/${repositoryName}/`
  : '/';

export default defineConfig({
  base: githubPagesBase,
  plugins: [react(), fundamentalsApiPlugin]
});
