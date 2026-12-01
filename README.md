# Kronus integration tool - API

## Introduction

Kronus Integration Tool is a private integration aggregation project designed to simplify and optimize data connectivity across multiple systems and platforms. It serves as a centralized hub for integrating various software applications and third-party services, enabling seamless communication. This readme provides an overview of the Kronus Integration Tool project.

## Technologies

```
NodeJS, Typescript, Prisma ORM, SQLite, Express
```

## Typed TV catalogue

All catalogue requests use the existing KIT API key in the Authorization Bearer header and return no-store JSON. Provider credentials are read only from `TMDB_ORIGIN_V3` and `TMDB_API_KEY_V3`.

| Method | Path | Parameters |
| --- | --- | --- |
| GET | `/api/v1/tmdb/search/tv` | `query` (1–100 characters), optional `page` (1–500), `language`, `year`, `first_air_date_year`, `include_adult=false` |
| GET | `/api/v1/tmdb/tv/{seriesId}` | Optional `language`; returns canonical series and season identities/counts |
| GET | `/api/v1/tmdb/tv/{seriesId}/season/{seasonNumber}` | Optional `language`; returns bounded episode identity, date and runtime without episode descriptions or credits |
| GET | `/api/v1/tmdb/tv/{seriesId}/season/{seasonNumber}/episode/{episodeNumber}` | Optional `language`; returns individual episode detail including localized name, overview and still |

The default locale is `en-US` (TMDB convention); MovieMux explicitly requests `pt-BR` or `en-US`. Special season/episode number zero is supported. The TV catalogue excludes adult content, enforces a shared 8-second provider deadline, and projects provider responses up to 8 MiB into a bounded 2 MiB response. Unknown/malformed provider data returns a sanitized unavailable response. No user rating, collection or XP state is stored by KIT.

Existing movie summary and unrelated TMDB passthrough routes are unchanged. Official v3 reference: [TV search](https://developer.themoviedb.org/reference/search-tv), [series](https://developer.themoviedb.org/reference/tv-series-details), [season](https://developer.themoviedb.org/reference/tv-season-details), [episode](https://developer.themoviedb.org/reference/tv-episode-details).

Local verification: `pnpm prisma generate`, `pnpm typecheck`, `pnpm test`, `pnpm build`. Tests use loopback synthetic provider data only; no real TMDB key or database is needed for the TV catalogue tests.
