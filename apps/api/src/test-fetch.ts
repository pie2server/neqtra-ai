import { setOutboundTransportForTests } from '@neqtra/integrations';

/** Tests only: outbound calls use the global `fetch` a test has mocked, with a readable body. */
export function useMockedFetch() {
  setOutboundTransportForTests(async (url, method, headers, body, _policy, signal) => {
    const res = await globalThis.fetch(url.toString(), {
      method,
      headers: Object.fromEntries(new Headers(headers)),
      body: body ? Buffer.from(body).toString('utf8') : undefined,
      signal,
      redirect: 'manual',
    });
    return {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
      body: Buffer.from(await res.arrayBuffer()),
    };
  });
}

/** Tests only: every provider accepts every key while `connect` runs. */
export async function acceptAnyKey<T>(connect: () => PromiseLike<T>): Promise<T> {
  setOutboundTransportForTests(async () => ({
    status: 200,
    statusText: 'OK',
    headers: new Headers({ 'content-type': 'application/json' }),
    body: Buffer.from('{"ok":true}'),
  }));
  try {
    return await connect();
  } finally {
    setOutboundTransportForTests(null);
  }
}
