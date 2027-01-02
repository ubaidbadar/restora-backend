import { AsyncLocalStorage } from 'node:async_hooks';
import { marketOf, type Market, type MarketSettings } from '@shared/market';

export interface TenantStore {
  restaurantId?: string;
  /** Queries see every restaurant. Only for code that scopes itself (auth lookups, public QR lookups, cleanup). */
  bypassTenant?: boolean;
  /** Where the restaurant is: its currency, clock, phone numbers and payment methods. */
  market?: Market;
}

export const tenantStorage = new AsyncLocalStorage<TenantStore>();

export function getTenantId(): string | undefined {
  return tenantStorage.getStore()?.restaurantId;
}

export function isBypassTenant(): boolean {
  return !!tenantStorage.getStore()?.bypassTenant;
}

/** Where the restaurant of this request is. Code that runs outside one restaurant gets the default, Pakistan. */
export const getMarket = (): Market => tenantStorage.getStore()?.market ?? marketOf();

/** True inside a request (or job) that set a tenant store, scoped or not. Outside one (scripts, tests) queries run as written. */
export function hasTenantStore(): boolean {
  return tenantStorage.getStore() !== undefined;
}

/*
 * `fn` is awaited inside the store on purpose: a Mongoose query is lazy and only runs when awaited,
 * so `runWithoutTenant(() => Model.find())` must await it here, not after the store is gone.
 */

/**
 * Runs `fn` scoped to one restaurant. Without an id, tenant queries inside `fn` fail instead of reading every restaurant.
 * Pass its `settings` whenever `fn` handles money, days, phone numbers or what is on sale.
 */
export function runWithTenant<T>(restaurantId: string | undefined, fn: () => PromiseLike<T> | T, settings?: MarketSettings): Promise<T> {
  const market = settings ? marketOf(settings) : tenantStorage.getStore()?.market;
  return tenantStorage.run({ restaurantId, bypassTenant: false, market }, async (): Promise<T> => await fn());
}

export function runWithoutTenant<T>(fn: () => PromiseLike<T> | T): Promise<T> {
  return tenantStorage.run({ bypassTenant: true, market: tenantStorage.getStore()?.market }, async (): Promise<T> => await fn());
}
