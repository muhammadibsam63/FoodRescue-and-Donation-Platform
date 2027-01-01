import { AsyncLocalStorage } from 'node:async_hooks';
export const requestContext = new AsyncLocalStorage();
export function currentStore() { return requestContext.getStore() || null; }
