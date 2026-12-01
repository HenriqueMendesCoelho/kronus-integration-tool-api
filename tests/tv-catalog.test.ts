import assert from "node:assert/strict";
import { createServer, request as httpRequest, Server } from "node:http";
import { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import { TvTmdbRepository } from "../src/repositories/implementations/TvTmdbRepository";
import { TvCatalogUseCase } from "../src/useCases/tmdb/tvCatalog/TvCatalogUseCase";
import { createTvCatalogRouter } from "../src/useCases/tmdb/tvCatalog/TvCatalogRoutes";

const prefix = "/api/v1/tmdb";
const bearer = "Bearer Kb.synthetic";
const key = "synthetic-provider-only";
const series = {
  adult: false,
  id: 42,
  name: "Série de teste",
  original_name: "Fixture Show",
  poster_path: "/poster.jpg",
  backdrop_path: null,
  first_air_date: "2024-02-29",
  overview: "Not required in catalogue summary",
  seasons: [
    { id: 103, season_number: 2, episode_count: 1 },
    { id: 101, season_number: 0, episode_count: null },
    { id: 102, season_number: 1, episode_count: 2 },
  ],
};
const episode = {
  id: 201,
  episode_number: 0,
  season_number: 0,
  show_id: 42,
  air_date: "",
  runtime: 0,
  name: "Special episode",
  overview: "Line one\nLine two",
  still_path: "/still.webp",
  crew: [{ name: "Provider-only spoiler" }],
  guest_stars: [{ name: "Provider-only spoiler" }],
};
const season = {
  id: 101,
  season_number: 0,
  episodes: [
    episode,
    {
      ...episode,
      id: 202,
      episode_number: 1,
      air_date: "2024-03-01",
      runtime: 25,
    },
  ],
};
const summary = {
  id: 42,
  name: "Série de teste",
  original_name: "Fixture Show",
  poster_path: "/poster.jpg",
  backdrop_path: null,
  first_air_date: "2024-02-29",
  adult: false,
};
const search = {
  page: 2,
  total_pages: 900,
  results: [series, { ...series, id: 43, adult: true }],
};

type UpstreamHandler = (
  url: URL,
  res: import("node:http").ServerResponse,
) => void;
async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
function json(
  res: import("node:http").ServerResponse,
  value: unknown,
  status = 200,
) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

async function fixture(
  handler?: UpstreamHandler,
  timeout = 8_000,
  authFails = false,
) {
  const calls: URL[] = [];
  const upstream = createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    calls.push(url);
    assert.equal(req.method, "GET");
    assert.equal(url.searchParams.get("api_key"), key);
    if (handler) return handler(url, res);
    if (url.pathname === "/3/search/tv") return json(res, search);
    if (url.pathname === "/3/tv/42") return json(res, series);
    if (url.pathname === "/3/tv/42/season/0") return json(res, season);
    if (url.pathname === "/3/tv/42/season/0/episode/0")
      return json(res, episode);
    json(res, { ignored: "provider failure" }, 404);
  });
  const origin = await listen(upstream);
  const app = express();
  app.use(express.json());
  app.use(
    createTvCatalogRouter(
      new TvCatalogUseCase(
        new TvTmdbRepository({ origin: origin + "/3/", key }),
        timeout,
      ),
      async (req, res, next) => {
        if (authFails)
          throw new Error("private authentication dependency diagnostics");
        if (req.get("authorization") !== bearer) {
          res.status(403).end();
          return;
        }
        next();
      },
    ),
  );
  // Existing generic movie/direct route comes after typed TV router.
  app.get(/^\/api\/v1\/tmdb\/.+$/, (_req, res) =>
    res.json({ legacy_passthrough: true }),
  );
  const server = createServer(app);
  const base = await listen(server);
  const get = async (
    path: string,
    token: string | null = bearer,
    method = "GET",
  ) => {
    const response = await fetch(base + prefix + path, {
      method,
      headers: token ? { authorization: token } : {},
    });
    const raw = await response.text();
    return {
      status: response.status,
      body: raw ? JSON.parse(raw) : null,
      cache: response.headers.get("cache-control"),
    };
  };
  return {
    base,
    calls,
    get,
    close: async () => {
      await close(server);
      await close(upstream);
    },
  };
}

test("localized search maps official v3 parameters and filters unexpected adult rows", async () => {
  const f = await fixture();
  try {
    const response = await f.get(
      "/search/tv?query=+S%C3%A9rie+&page=2&language=pt-br&include_adult=false&year=2024&first_air_date_year=2020",
    );
    assert.equal(response.status, 200);
    assert.equal(response.cache, "no-store");
    assert.deepEqual(response.body, {
      page: 2,
      total_pages: 500,
      results: [summary],
    });
    assert.equal(f.calls.length, 1);
    const url = f.calls[0];
    assert.equal(url.pathname, "/3/search/tv");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      query: "Série",
      page: "2",
      language: "pt-BR",
      include_adult: "false",
      year: "2024",
      first_air_date_year: "2020",
      api_key: key,
    });
  } finally {
    await f.close();
  }
});

test("series, season specials and individual episode exact stable fields; list excludes spoilers", async () => {
  const f = await fixture();
  try {
    assert.deepEqual((await f.get("/tv/42?language=pt-BR")).body, {
      ...summary,
      seasons: [
        { id: 101, season_number: 0, episode_count: null },
        { id: 102, season_number: 1, episode_count: 2 },
        { id: 103, season_number: 2, episode_count: 1 },
      ],
    });
    const list = await f.get("/tv/42/season/0?language=en-US");
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, {
      id: 101,
      season_number: 0,
      episodes: [
        {
          id: 201,
          episode_number: 0,
          season_number: 0,
          show_id: 42,
          air_date: null,
          runtime: null,
        },
        {
          id: 202,
          episode_number: 1,
          season_number: 0,
          show_id: 42,
          air_date: "2024-03-01",
          runtime: 25,
        },
      ],
    });
    const detail = await f.get("/tv/42/season/0/episode/0");
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body, {
      id: 201,
      episode_number: 0,
      season_number: 0,
      show_id: 42,
      air_date: null,
      runtime: null,
      name: "Special episode",
      overview: "Line one\nLine two",
      still_path: "/still.webp",
    });
    assert.deepEqual(
      f.calls.map((url) => url.pathname),
      [
        "/3/tv/42",
        "/3/tv/42",
        "/3/tv/42/season/0",
        "/3/tv/42",
        "/3/tv/42/season/0/episode/0",
      ],
    );
    assert.equal(f.calls.at(-1)?.searchParams.get("language"), "en-US");
    assert.deepEqual((await f.get("/movie/123/summary")).body, {
      legacy_passthrough: true,
    });
    assert.deepEqual((await f.get("/movie/123/credits")).body, {
      legacy_passthrough: true,
    });
    assert.deepEqual((await f.get("/tv/42/aggregate_credits")).body, {
      legacy_passthrough: true,
    });
    assert.equal(f.calls.length, 5);
  } finally {
    await f.close();
  }
});

test("invalid input and unauthenticated requests stop before provider", async () => {
  const f = await fixture();
  try {
    for (const path of [
      "/search/tv",
      "/search/tv?query=",
      "/search/tv?query=" + "x".repeat(101),
      "/search/tv?query=x&page=0",
      "/search/tv?query=x&page=501",
      "/search/tv?query=x&include_adult=true",
      "/search/tv?query=x&language=unsupported",
      "/search/tv?query=x&year=999",
      "/search/tv?query=x&page=1&page=2",
      "/search/tv?query=x&%71uery=another",
      "/search/tv?query=%",
      "/search/tv?query=%00",
      "/tv/42?append_to_response=credits",
      "/tv/42?language=en-US&language=pt-BR",
      "/tv/0",
      "/tv/2147483648",
      "/tv/042",
      "/tv/%34%32",
      "/tv/42/",
      "/tv/42/season/-1",
      "/tv/42/season/0/episode/2147483648",
    ]) {
      const response = await f.get(path);
      assert.equal(response.status, 400, path);
      assert.deepEqual(response.body, { code: "tv.invalid_request" });
      assert.equal(response.cache, "no-store");
    }
    assert.equal((await f.get("/tv/42", null)).status, 403);
    assert.equal((await f.get("/tv/42", "Bearer Kb.unknown")).status, 403);
    assert.equal((await f.get("/tv/42", bearer, "HEAD")).status, 400);
    const withBody = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        f.base + prefix + "/tv/42",
        {
          method: "GET",
          headers: {
            authorization: bearer,
            "content-type": "application/json",
            "content-length": "2",
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode!));
        },
      );
      req.once("error", reject);
      req.end("{}");
    });
    assert.equal(withBody, 400);
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});

test("auth dependency failure is sanitized and never contacts provider", async () => {
  const f = await fixture(undefined, 8_000, true);
  try {
    const response = await f.get("/tv/42");
    assert.equal(response.status, 503);
    assert.deepEqual(response.body, { code: "tv.authorization_unavailable" });
    assert.equal(response.cache, "no-store");
    assert.equal(f.calls.length, 0);
  } finally {
    await f.close();
  }
});

test("adult and missing parent gate independent child lookup", async () => {
  for (const parent of [{ ...series, adult: true }, null]) {
    const f = await fixture((_url, res) =>
      parent ? json(res, parent) : json(res, { internal: key }, 404),
    );
    try {
      for (const path of [
        "/tv/42",
        "/tv/42/season/0",
        "/tv/42/season/0/episode/0",
      ]) {
        const result = await f.get(path);
        assert.equal(result.status, 404);
        assert.deepEqual(result.body, { code: "tv.not_found" });
      }
      assert.deepEqual(
        f.calls.map((x) => x.pathname),
        Array(3).fill("/3/tv/42"),
      );
    } finally {
      await f.close();
    }
  }
});

test("nullable display fields and original-name fallback preserve consumer compatibility", async () => {
  const f = await fixture((_url, res) =>
    json(res, {
      page: 1,
      total_pages: 1,
      results: [
        {
          id: 50,
          adult: false,
          name: " ",
          original_name: "Original",
          poster_path: "",
          first_air_date: "",
        },
      ],
    }),
  );
  try {
    const response = await f.get("/search/tv?query=Original");
    assert.deepEqual(response.body, {
      page: 1,
      total_pages: 1,
      results: [
        {
          id: 50,
          name: "Original",
          original_name: "Original",
          poster_path: null,
          backdrop_path: null,
          first_air_date: null,
          adult: false,
        },
      ],
    });
  } finally {
    await f.close();
  }
});

test("empty search returns the requested empty bounded page and default locale", async () => {
  const f = await fixture((_url, res) =>
    json(res, { page: 1, total_pages: 0, results: [] }),
  );
  try {
    assert.deepEqual((await f.get("/search/tv?query=Empty")).body, {
      page: 1,
      total_pages: 0,
      results: [],
    });
    assert.equal(f.calls[0].searchParams.get("language"), "en-US");
  } finally {
    await f.close();
  }
});

test("malformed projected provider values are unavailable, never forwarded", async () => {
  const invalidCases: [string, unknown][] = [
    ["/search/tv?query=x&page=2", { ...search, total_pages: 0 }],
    ["/search/tv?query=x&page=2", { ...search, page: 1 }],
    [
      "/search/tv?query=x&page=2",
      { ...search, results: Array(21).fill(series) },
    ],
    ["/search/tv?query=x&page=2", { ...search, results: [series, series] }],
    [
      "/search/tv?query=x&page=2",
      { ...search, results: [{ ...series, adult: undefined }] },
    ],
    ["/tv/42", { ...series, id: 99 }],
    ["/tv/42", { ...series, adult: "false" }],
    ["/tv/42", { ...series, poster_path: "not-a-relative-media-file" }],
    ["/tv/42", { ...series, first_air_date: "2024-02-30" }],
    ["/tv/42", { ...series, seasons: [series.seasons[0], series.seasons[0]] }],
    ["/tv/42", { ...series, seasons: Array(201).fill(series.seasons[0]) }],
    ["/tv/42/season/0", { ...season, season_number: 1 }],
    ["/tv/42/season/0", { ...season, episodes: [episode, episode] }],
    ["/tv/42/season/0", { ...season, episodes: [{ ...episode, show_id: 99 }] }],
    ["/tv/42/season/0", { ...season, episodes: [{ ...episode, runtime: -1 }] }],
    ["/tv/42/season/0", { ...season, episodes: Array(501).fill(episode) }],
    ["/tv/42/season/0/episode/0", { ...episode, episode_number: 1 }],
  ];
  for (const [path, response] of invalidCases) {
    const f = await fixture((url, res) =>
      json(
        res,
        path.includes("/season/") && url.pathname === "/3/tv/42"
          ? series
          : response,
      ),
    );
    try {
      const result = await f.get(path);
      assert.equal(result.status, 502, path);
      assert.deepEqual(result.body, { code: "tv.catalog_unavailable" });
      assert.equal(result.cache, "no-store");
    } finally {
      await f.close();
    }
  }
});

test("large upstream season is projected below consumer response cap; oversized input is unavailable", async () => {
  const rawLarge = {
    ...season,
    episodes: [{ ...episode, provider_only: "x".repeat(3 * 1024 * 1024) }],
  };
  const f = await fixture((url, res) =>
    json(res, url.pathname === "/3/tv/42" ? series : rawLarge),
  );
  try {
    const result = await f.get("/tv/42/season/0");
    assert.equal(result.status, 200);
    assert.ok(Buffer.byteLength(JSON.stringify(result.body)) < 1024);
    assert.ok(!Object.hasOwn(result.body.episodes[0], "provider_only"));
  } finally {
    await f.close();
  }
  const big = await fixture((_url, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    for (let i = 0; i < 9; i++) res.write("x".repeat(1024 * 1024));
    res.end();
  });
  try {
    const result = await big.get("/tv/42");
    assert.equal(result.status, 502);
    assert.deepEqual(result.body, { code: "tv.catalog_unavailable" });
  } finally {
    await big.close();
  }
});

test("upstream failures and redirects are sanitized; no retry or redirect follow", async () => {
  for (const status of [301, 429, 500]) {
    const f = await fixture((_url, res) => {
      res.writeHead(status, {
        location: "/unexpected",
        "content-type": "application/json",
      });
      res.end(JSON.stringify({ private: key }));
    });
    try {
      const result = await f.get("/tv/42");
      assert.equal(result.status, 502);
      assert.deepEqual(result.body, { code: "tv.catalog_unavailable" });
      assert.equal(f.calls.length, 1);
    } finally {
      await f.close();
    }
  }
  const malformed = await fixture((_url, res) => res.end("{broken"));
  try {
    assert.deepEqual((await malformed.get("/tv/42")).body, {
      code: "tv.catalog_unavailable",
    });
  } finally {
    await malformed.close();
  }
});

test("one shared provider deadline covers parent and child rather than restarting the budget", async () => {
  const f = await fixture((url, res) => {
    const parent = url.pathname === "/3/tv/42";
    setTimeout(
      () => {
        if (!res.destroyed) json(res, parent ? series : season);
      },
      parent ? 80 : 150,
    );
  }, 180);
  try {
    const start = Date.now();
    const result = await f.get("/tv/42/season/0");
    assert.equal(result.status, 502);
    assert.ok(Date.now() - start < 700);
    assert.deepEqual(
      f.calls.map((x) => x.pathname),
      ["/3/tv/42", "/3/tv/42/season/0"],
    );
  } finally {
    await f.close();
  }
});
