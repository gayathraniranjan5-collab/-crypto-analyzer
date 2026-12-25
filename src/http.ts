import { CapacitorHttp } from '@capacitor/core';

/** The server answered but refused, so trying another host would not help. */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Requests go through Android itself, which is not subject to the web view's CORS checks. */
export async function getJson<T>(url: string): Promise<T> {
  const res = await CapacitorHttp.get({ url, connectTimeout: 12_000, readTimeout: 12_000 });
  if (res.status !== 200) throw new HttpError(res.status);
  return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as T;
}

/** Tries each host in turn until one can be reached. */
export async function getFrom<T>(hosts: string[], path: string): Promise<T> {
  let failure: unknown;
  for (const host of hosts) {
    try {
      return await getJson<T>(host + path);
    } catch (e) {
      if (e instanceof HttpError && [400, 403, 418, 429].includes(e.status)) throw e;
      failure = e;
    }
  }
  throw failure;
}
