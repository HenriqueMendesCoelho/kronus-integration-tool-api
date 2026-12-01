import { missingTvCatalog, unavailableTvCatalog } from "./TvCatalogError";

export const maxInt = 2_147_483_647;
type JsonObject = Record<string, unknown>;
const mediaPattern = /^\/[A-Za-z0-9_-]{1,220}\.(?:jpg|jpeg|png|webp)$/i;
const control = /[\p{Cc}\uD800-\uDFFF]/u;
const overviewControl =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uD800-\uDFFF]/u;

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw unavailableTvCatalog();
  return value as JsonObject;
}
function integer(value: unknown, min: number, max = maxInt): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    throw unavailableTvCatalog();
  return value;
}
function optionalInt(value: unknown, min: number): number | null {
  return value === undefined || value === null ? null : integer(value, min);
}
function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw unavailableTvCatalog();
  return value;
}
function text(
  value: unknown,
  max: number,
  allowNewlines = false,
): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    (allowNewlines ? overviewControl : control).test(value)
  )
    throw unavailableTvCatalog();
  const clean = value.trim();
  if (!clean) return null;
  if (Array.from(clean).length > max) throw unavailableTvCatalog();
  return clean;
}
function media(value: unknown): string | null {
  const result = text(value, 255);
  if (result !== null && !mediaPattern.test(result))
    throw unavailableTvCatalog();
  return result;
}
function date(value: unknown): string | null {
  const result = text(value, 10);
  if (result === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) throw unavailableTvCatalog();
  const parsed = new Date(result + "T00:00:00Z");
  if (
    !Number.isFinite(parsed.valueOf()) ||
    parsed.toISOString().slice(0, 10) !== result
  )
    throw unavailableTvCatalog();
  return result;
}
function runtime(value: unknown): number | null {
  if (value === undefined || value === null || value === 0) return null;
  return integer(value, 1);
}
function addUnique<T>(seen: Set<T>, value: T) {
  if (seen.has(value)) throw unavailableTvCatalog();
  seen.add(value);
}
function adult(row: JsonObject): boolean {
  if (typeof row.adult !== "boolean") throw unavailableTvCatalog();
  return row.adult;
}

/** Same minimal TV shape that the MovieMux KIT provider consumes. */
function summary(row: JsonObject) {
  const original_name = text(row.original_name, 200);
  const name = text(row.name, 200) ?? original_name;
  if (name === null) throw unavailableTvCatalog();
  return {
    id: integer(row.id, 1),
    name,
    original_name,
    poster_path: media(row.poster_path),
    backdrop_path: media(row.backdrop_path),
    first_air_date: date(row.first_air_date),
    adult: false as const,
  };
}

export function projectTvSearch(input: unknown, requestedPage: number) {
  const body = object(input);
  const page = integer(body.page, 1);
  const pages = integer(body.total_pages, 0);
  if (page !== requestedPage || (pages > 0 && page > pages))
    throw unavailableTvCatalog();
  const ids = new Set<number>();
  const results: ReturnType<typeof summary>[] = [];
  const rows = array(body.results, 20);
  if (pages === 0 && rows.length > 0) throw unavailableTvCatalog();
  for (const raw of rows) {
    const row = object(raw);
    addUnique(ids, integer(row.id, 1));
    if (!adult(row)) results.push(summary(row));
  }
  return { page, total_pages: Math.min(500, pages), results };
}

export function requireNonadultParent(
  input: unknown,
  seriesId: number,
): JsonObject {
  const row = object(input);
  if (integer(row.id, 1) !== seriesId) throw unavailableTvCatalog();
  if (adult(row)) throw missingTvCatalog();
  return row;
}

export function projectTvSeries(input: unknown, seriesId: number) {
  const row = requireNonadultParent(input, seriesId);
  const ids = new Set<number>(),
    numbers = new Set<number>();
  const seasons = array(row.seasons, 200)
    .map((raw) => {
      const season = object(raw);
      const id = integer(season.id, 1);
      const season_number = integer(season.season_number, 0);
      addUnique(ids, id);
      addUnique(numbers, season_number);
      return {
        id,
        season_number,
        episode_count: optionalInt(season.episode_count, 0),
      };
    })
    .sort((a, b) => a.season_number - b.season_number);
  return { ...summary(row), seasons };
}

function projectEpisodeIdentity(
  input: unknown,
  seriesId: number,
  seasonNumber: number,
) {
  const row = object(input);
  if (
    row.season_number !== undefined &&
    row.season_number !== null &&
    integer(row.season_number, 0) !== seasonNumber
  )
    throw unavailableTvCatalog();
  if (
    row.show_id !== undefined &&
    row.show_id !== null &&
    integer(row.show_id, 1) !== seriesId
  )
    throw unavailableTvCatalog();
  return {
    id: integer(row.id, 1),
    episode_number: integer(row.episode_number, 0),
    season_number: seasonNumber,
    show_id: seriesId,
    air_date: date(row.air_date),
    runtime: runtime(row.runtime),
  };
}

export function projectTvSeason(
  input: unknown,
  seriesId: number,
  seasonNumber: number,
) {
  const row = object(input);
  if (integer(row.season_number, 0) !== seasonNumber)
    throw unavailableTvCatalog();
  if (
    row.show_id !== undefined &&
    row.show_id !== null &&
    integer(row.show_id, 1) !== seriesId
  )
    throw unavailableTvCatalog();
  const ids = new Set<number>(),
    numbers = new Set<number>();
  const episodes = array(row.episodes, 500)
    .map((raw) => {
      const episode = projectEpisodeIdentity(raw, seriesId, seasonNumber);
      addUnique(ids, episode.id);
      addUnique(numbers, episode.episode_number);
      return episode;
    })
    .sort((a, b) => a.episode_number - b.episode_number);
  return { id: integer(row.id, 1), season_number: seasonNumber, episodes };
}

export function projectTvEpisode(
  input: unknown,
  seriesId: number,
  seasonNumber: number,
  episodeNumber: number,
) {
  const row = object(input);
  // Individual TMDB details identify their exact season and episode.
  if (integer(row.season_number, 0) !== seasonNumber)
    throw unavailableTvCatalog();
  const episode = projectEpisodeIdentity(row, seriesId, seasonNumber);
  if (episode.episode_number !== episodeNumber) throw unavailableTvCatalog();
  return {
    ...episode,
    name: text(row.name, 200),
    overview: text(row.overview, 4096, true),
    still_path: media(row.still_path),
  };
}
