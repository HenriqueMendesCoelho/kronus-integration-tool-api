import { NextFunction, Request, Response, Router } from "express";
import { TvCatalogUseCase } from "./TvCatalogUseCase";
import {
  deniedTvRequest,
  invalidTvRequest,
  TvCatalogError,
  unavailableTvAuth,
  unavailableTvCatalog,
} from "./TvCatalogError";
import { maxInt } from "./TvCatalogProjection";

const prefix = "/api/v1/tmdb";
const maxOutputBytes = 2 * 1024 * 1024;
const maxQueryBytes = 4096;
type Authorize = (req: Request, res: Response, next: NextFunction) => unknown;

function replyError(res: Response, error: unknown) {
  if (res.headersSent) return;
  const safe = error instanceof TvCatalogError ? error : unavailableTvCatalog();
  res.status(safe.status).json({ code: safe.code });
}

function authorizeTv(authorize: Authorize) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "no-store");
    const authorization = req.get("authorization");
    if (
      !authorization ||
      !/^Bearer Kb\.[A-Za-z0-9+/=]{1,256}$/.test(authorization)
    ) {
      return replyError(res, deniedTvRequest());
    }
    // Existing key store remains authoritative. Express 4 does not await
    // middleware promises, so handle dependency failure on this new scope.
    try {
      Promise.resolve(
        authorize(req, res, (err) => {
          if (err) replyError(res, unavailableTvAuth());
          else next();
        }),
      ).catch(() => replyError(res, unavailableTvAuth()));
    } catch {
      replyError(res, unavailableTvAuth());
    }
  };
}

function decimal(value: string | undefined, min: number, max = maxInt): number {
  if (!value || !/^(?:0|[1-9]\d{0,9})$/.test(value)) throw invalidTvRequest();
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max)
    throw invalidTvRequest();
  return result;
}

function parameters(req: Request, allowed: string[]): Map<string, string> {
  if (
    req.method !== "GET" ||
    (req.get("content-length") !== undefined &&
      req.get("content-length") !== "0") ||
    req.get("transfer-encoding") !== undefined ||
    (req.body !== undefined &&
      req.body !== null &&
      (typeof req.body !== "object" || Object.keys(req.body).length > 0))
  ) {
    throw invalidTvRequest();
  }
  const question = req.originalUrl.indexOf("?");
  const raw = question < 0 ? "" : req.originalUrl.slice(question + 1);
  if (Buffer.byteLength(raw, "utf8") > maxQueryBytes) throw invalidTvRequest();
  const output = new Map<string, string>();
  if (!raw) return output;
  for (const part of raw.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) throw invalidTvRequest();
    try {
      const key = decodeURIComponent(part.slice(0, eq).replace(/\+/g, " "));
      const value = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
      if (!allowed.includes(key) || output.has(key)) throw invalidTvRequest();
      output.set(key, value);
    } catch {
      throw invalidTvRequest();
    }
  }
  return output;
}
function locale(value: string | undefined) {
  if (value === undefined) return "en-US";
  const match = /^([A-Za-z]{2})(?:-([A-Za-z]{2}))?$/.exec(value);
  if (!match) throw invalidTvRequest();
  return (
    match[1].toLowerCase() + (match[2] ? "-" + match[2].toUpperCase() : "")
  );
}
function canonical(req: Request, path: string) {
  // Express accepts case/encoded aliases and trailing slashes by default.
  // New catalogue paths use exactly the consumer's documented canonical path.
  if (req.path !== prefix + path) throw invalidTvRequest();
}
function queryText(value: string | undefined) {
  if (value === undefined || /[\p{Cc}\uD800-\uDFFF]/u.test(value))
    throw invalidTvRequest();
  const query = value.trim();
  if (!query || Array.from(query).length > 100) throw invalidTvRequest();
  return query;
}

export function createTvCatalogRouter(
  catalog: TvCatalogUseCase,
  authorize: Authorize,
) {
  const router = Router();
  const secure = authorizeTv(authorize);
  const route = (path: string, action: (req: Request) => Promise<unknown>) => {
    router.get(prefix + path, secure, async (req, res) => {
      try {
        const result = await action(req);
        const json = JSON.stringify(result);
        if (Buffer.byteLength(json, "utf8") > maxOutputBytes)
          throw unavailableTvCatalog();
        res.status(200).type("application/json").send(json);
      } catch (error) {
        replyError(res, error);
      }
    });
  };

  route("/search/tv", async (req) => {
    canonical(req, "/search/tv");
    const params = parameters(req, [
      "query",
      "page",
      "language",
      "include_adult",
      "first_air_date_year",
      "year",
    ]);
    if (params.has("include_adult") && params.get("include_adult") !== "false")
      throw invalidTvRequest();
    return catalog.search({
      query: queryText(params.get("query")),
      page: params.has("page") ? decimal(params.get("page"), 1, 500) : 1,
      language: locale(params.get("language")),
      ...(params.has("first_air_date_year")
        ? {
            firstAirDateYear: decimal(
              params.get("first_air_date_year"),
              1000,
              9999,
            ),
          }
        : {}),
      ...(params.has("year")
        ? { year: decimal(params.get("year"), 1000, 9999) }
        : {}),
    });
  });

  route("/tv/:seriesId", async (req) => {
    const id = decimal(req.params.seriesId, 1);
    canonical(req, "/tv/" + id);
    return catalog.series(
      id,
      locale(parameters(req, ["language"]).get("language")),
    );
  });

  route("/tv/:seriesId/season/:seasonNumber", async (req) => {
    const id = decimal(req.params.seriesId, 1);
    const season = decimal(req.params.seasonNumber, 0);
    canonical(req, "/tv/" + id + "/season/" + season);
    return catalog.season(
      id,
      season,
      locale(parameters(req, ["language"]).get("language")),
    );
  });

  route(
    "/tv/:seriesId/season/:seasonNumber/episode/:episodeNumber",
    async (req) => {
      const id = decimal(req.params.seriesId, 1);
      const season = decimal(req.params.seasonNumber, 0);
      const episode = decimal(req.params.episodeNumber, 0);
      canonical(req, "/tv/" + id + "/season/" + season + "/episode/" + episode);
      return catalog.episode(
        id,
        season,
        episode,
        locale(parameters(req, ["language"]).get("language")),
      );
    },
  );

  return router;
}
