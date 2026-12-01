import { ITvTmdbRepository } from "../../../repositories/ITvTmdbRepository";
import {
  projectTvEpisode,
  projectTvSearch,
  projectTvSeason,
  projectTvSeries,
  requireNonadultParent,
} from "./TvCatalogProjection";

export interface TvSearch {
  query: string;
  page: number;
  language: string;
  firstAirDateYear?: number;
  year?: number;
}

/** One provider budget per operation, including independent parent verification. */
export class TvCatalogUseCase {
  constructor(
    private readonly provider: ITvTmdbRepository,
    private readonly timeoutMs = 8_000,
  ) {}

  async search(input: TvSearch) {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const body = await this.provider.get(
      "/search/tv",
      {
        query: input.query,
        page: input.page,
        language: input.language,
        include_adult: false,
        ...(input.firstAirDateYear === undefined
          ? {}
          : { first_air_date_year: input.firstAirDateYear }),
        ...(input.year === undefined ? {} : { year: input.year }),
      },
      signal,
    );
    return projectTvSearch(body, input.page);
  }

  async series(seriesId: number, language: string) {
    const signal = AbortSignal.timeout(this.timeoutMs);
    return projectTvSeries(
      await this.provider.get("/tv/" + seriesId, { language }, signal),
      seriesId,
    );
  }

  async season(seriesId: number, seasonNumber: number, language: string) {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const series = "/tv/" + seriesId;
    requireNonadultParent(
      await this.provider.get(series, { language }, signal),
      seriesId,
    );
    return projectTvSeason(
      await this.provider.get(
        series + "/season/" + seasonNumber,
        { language },
        signal,
      ),
      seriesId,
      seasonNumber,
    );
  }

  async episode(
    seriesId: number,
    seasonNumber: number,
    episodeNumber: number,
    language: string,
  ) {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const series = "/tv/" + seriesId;
    requireNonadultParent(
      await this.provider.get(series, { language }, signal),
      seriesId,
    );
    return projectTvEpisode(
      await this.provider.get(
        series + "/season/" + seasonNumber + "/episode/" + episodeNumber,
        { language },
        signal,
      ),
      seriesId,
      seasonNumber,
      episodeNumber,
    );
  }
}
