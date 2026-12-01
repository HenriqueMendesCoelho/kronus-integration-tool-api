export type TvProviderQuery = Readonly<
  Record<string, string | number | boolean>
>;

/** Only server-constructed, read-only TV metadata paths are accepted. */
export interface ITvTmdbRepository {
  get(
    path: string,
    query: TvProviderQuery,
    signal: AbortSignal,
  ): Promise<unknown>;
}
