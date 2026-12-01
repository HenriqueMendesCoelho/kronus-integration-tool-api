export class TvCatalogError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 502 | 503,
    public readonly code: string,
  ) {
    super(code);
  }
}

export const invalidTvRequest = () =>
  new TvCatalogError(400, "tv.invalid_request");
export const unavailableTvCatalog = () =>
  new TvCatalogError(502, "tv.catalog_unavailable");
export const missingTvCatalog = () => new TvCatalogError(404, "tv.not_found");
export const deniedTvRequest = () => new TvCatalogError(403, "tv.unauthorized");
export const unavailableTvAuth = () =>
  new TvCatalogError(503, "tv.authorization_unavailable");
