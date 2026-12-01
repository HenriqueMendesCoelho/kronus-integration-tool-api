import { ITvTmdbRepository, TvProviderQuery } from "../ITvTmdbRepository";
import {
  missingTvCatalog,
  TvCatalogError,
  unavailableTvCatalog,
} from "../../useCases/tmdb/tvCatalog/TvCatalogError";

const rawLimit = 8 * 1024 * 1024;
const allowedPath =
  /^\/(?:search\/tv|tv\/[1-9]\d*(?:\/season\/(?:0|[1-9]\d*)(?:\/episode\/(?:0|[1-9]\d*))?)?)$/;

export interface TvProviderConfig {
  origin?: string;
  key?: string;
}

/**
 * Dedicated read-only TV adapter. The origin and credentials come from the
 * existing server configuration; caller input is never used as a URL.
 * Movie passthrough and summary retain their existing transport.
 */
export class TvTmdbRepository implements ITvTmdbRepository {
  constructor(
    private readonly config: TvProviderConfig = {
      origin: process.env.TMDB_ORIGIN_V3,
      key: process.env.TMDB_API_KEY_V3,
    },
  ) {}

  async get(
    path: string,
    query: TvProviderQuery,
    signal: AbortSignal,
  ): Promise<unknown> {
    try {
      if (!allowedPath.test(path) || !this.config.origin || !this.config.key) {
        throw unavailableTvCatalog();
      }
      const url = new URL(this.config.origin);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw unavailableTvCatalog();
      }
      url.pathname = url.pathname.replace(/\/+$/, "") + path;
      // Explicitly refuse a caller-provided credential even if the port is
      // accidentally used outside the typed use case in future.
      if (Object.hasOwn(query, "api_key")) throw unavailableTvCatalog();
      for (const [name, value] of Object.entries(query)) {
        url.searchParams.set(name, String(value));
      }
      url.searchParams.set("api_key", this.config.key);
      const response = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        redirect: "manual",
        signal,
      });
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        throw missingTvCatalog();
      }
      if (response.status !== 200 || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw unavailableTvCatalog();
      }
      const length = response.headers.get("content-length");
      if (length !== null && Number(length) > rawLimit) {
        await response.body.cancel().catch(() => undefined);
        throw unavailableTvCatalog();
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.length;
          if (bytes > rawLimit) {
            await reader.cancel().catch(() => undefined);
            throw unavailableTvCatalog();
          }
          chunks.push(chunk.value);
        }
      } finally {
        reader.releaseLock();
      }
      if (!bytes) throw unavailableTvCatalog();
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks),
      );
      return JSON.parse(raw) as unknown;
    } catch (error) {
      // No upstream URL, body, headers, key or provider diagnostics leave here.
      if (error instanceof TvCatalogError) throw error;
      throw unavailableTvCatalog();
    }
  }
}
