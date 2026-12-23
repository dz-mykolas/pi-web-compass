import * as host from "@earendil-works/pi-roam/v1/server";
import { makeExtras } from "./catalog.ts";
export type { Credentials, TransportFactory } from "./catalog.ts";
import type { CatalogStore } from "./cache.ts";
export const createExtras = (store?: CatalogStore) => makeExtras(host, store);
