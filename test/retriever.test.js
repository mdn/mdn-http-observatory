import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { describe, it } from "node:test";
import tls from "node:tls";

import { assert } from "chai";

import { CONFIG } from "../src/config.js";
import { buildRequestHeaders, retrieve } from "../src/retriever/retriever.js";
import { Session } from "../src/retriever/session.js";
import { detectTlsSupport } from "../src/retriever/url.js";
import { Site } from "../src/site.js";
import { Resources } from "../src/types.js";

/** @type {http.RequestListener} */
function handler(_req, res) {
  res.end("ok");
}

/**
 * @param {string} file
 */
function fixture(file) {
  return fs.readFileSync(path.join("test", "fixtures", file));
}

/**
 * @param {import("node:net").Server} server
 */
function listeningPort(server) {
  return /** @type {import("node:net").AddressInfo} */ (server.address()).port;
}

/**
 * @param {...import("node:net").Server} servers
 */
async function listen(...servers) {
  await Promise.all(
    servers.map((server) => once(server.listen(0), "listening"))
  );
}

/**
 * @param {...(http.Server | https.Server)} servers
 */
async function close(...servers) {
  await Promise.all(
    servers.map((server) => {
      server.closeAllConnections();
      return once(server.close(), "close");
    })
  );
}

describe("buildRequestHeaders", () => {
  const customHeaders = ["Authorization: Bearer secret", "X-Custom: value"];

  it("always includes custom headers in HTTPS headers", () => {
    const { https } = buildRequestHeaders({
      customHeaders,
      sendHeadersOverHttp: false,
    });
    assert.include(https, "Authorization: Bearer secret");
    assert.include(https, "X-Custom: value");
  });

  it("excludes custom headers from HTTP headers by default (sendHeadersOverHttp=false)", () => {
    const { http } = buildRequestHeaders({
      customHeaders,
      sendHeadersOverHttp: false,
    });
    assert.notInclude(http, "Authorization: Bearer secret");
    assert.notInclude(http, "X-Custom: value");
  });

  it("excludes custom headers from HTTP headers when sendHeadersOverHttp is undefined", () => {
    const { http } = buildRequestHeaders({ customHeaders });
    assert.notInclude(http, "Authorization: Bearer secret");
    assert.notInclude(http, "X-Custom: value");
  });

  it("includes custom headers in HTTP headers when sendHeadersOverHttp=true", () => {
    const { http } = buildRequestHeaders({
      customHeaders,
      sendHeadersOverHttp: true,
    });
    assert.include(http, "Authorization: Bearer secret");
    assert.include(http, "X-Custom: value");
  });

  it("still includes standard headers for both HTTP and HTTPS regardless of custom headers", () => {
    const { http, https } = buildRequestHeaders({});
    assert.isNotEmpty(http);
    assert.isNotEmpty(https);
  });

  it("does not bleed custom headers between calls (no mutation)", () => {
    const headers = ["X-Secret: token"];
    buildRequestHeaders({ customHeaders: headers, sendHeadersOverHttp: true });
    const { http } = buildRequestHeaders({ customHeaders: headers });
    assert.notInclude(http, "X-Secret: token");
  });
});

describe("TestRetriever", () => {
  if (CONFIG.tests.hostForPortAndPathChecks !== "") {
    it("detects tls on a custom port", { timeout: 10_000 }, async () => {
      let site = Site.fromSiteString(
        `${CONFIG.tests.hostForPortAndPathChecks}:8443`
      );
      let res = await detectTlsSupport(site);
      assert.isTrue(res);
      site = Site.fromSiteString(
        `${CONFIG.tests.hostForPortAndPathChecks}:8080`
      );
      res = await detectTlsSupport(site);
      assert.isFalse(res);
      site = Site.fromSiteString(
        `${CONFIG.tests.hostForPortAndPathChecks}:8684`
      );
      try {
        await detectTlsSupport(site);
        throw new Error("scan should throw");
      } catch (error) {
        if (error instanceof Error) {
          assert.equal(error.name, "site-down");
        } else {
          throw new Error("Unexpected error type", { cause: error });
        }
      }
    });
  }

  it(
    "correctly uses port and path on retrieving",
    { timeout: 6000 },
    async () => {
      const cert = fixture("localhost-cert.pem");
      const httpsServer = https.createServer(
        { key: fixture("localhost-cert-key.pem"), cert },
        (req, res) => {
          if (req.url === "/test") {
            res.writeHead(301, { Location: "/test/" }).end();
          } else {
            res.end("ok");
          }
        }
      );
      const defaultCaCerts = tls.getCACertificates("default");
      await listen(httpsServer);
      const httpsPort = listeningPort(httpsServer);
      const httpServer = http.createServer((req, res) => {
        res
          .writeHead(301, {
            Location: `https://127.0.0.1:${httpsPort}${req.url}`,
          })
          .end();
      });
      await listen(httpServer);
      const httpPort = listeningPort(httpServer);
      try {
        tls.setDefaultCACertificates([...defaultCaCerts, cert.toString()]);
        const site = Site.fromSiteString(`127.0.0.1:${httpsPort}/test`);
        const requests = await retrieve(site, { httpPort });
        assert(requests.responses.auto);
        assert(requests.responses.auto.verified);
        // `auto` falls back to HTTP, so check that the HTTPS session itself used the port.
        assert.equal(requests.responses.https?.status, 200);
        assert.equal(
          requests.session?.url.href,
          `https://127.0.0.1:${httpsPort}/test`
        );
        assert.deepEqual(
          requests.responses.httpRedirects.map(({ url, status }) => [
            url.href,
            status,
          ]),
          [
            [`http://127.0.0.1:${httpPort}/test`, 301],
            [`https://127.0.0.1:${httpsPort}/test`, 301],
            [`https://127.0.0.1:${httpsPort}/test/`, 200],
          ]
        );
      } finally {
        await close(httpsServer, httpServer);
        tls.setDefaultCACertificates(defaultCaCerts);
      }
    }
  );

  it("test retrieve mdn", { timeout: 10_000 }, async () => {
    const site = Site.fromSiteString("developer.mozilla.org/en-US");
    const requests = await retrieve(site);
    // console.log("REQUESTS", requests);
    assert.isNotNull(requests.resources.path);
    assert.isNotNull(requests.responses.auto);
    assert.isNotNull(requests.responses.http);
    assert.isNotNull(requests.responses.https);
    assert.isNumber(requests.responses.http.status);
    assert.isNumber(requests.responses.https.status);
    assert.instanceOf(requests.session, Session);
    assert.equal(requests.site.hostname, "developer.mozilla.org");
    assert.equal(requests.responses.httpRedirects.length, 3);
    // The HTTPS redirect chain must come from the HTTPS session, so it starts
    // on https: (a regression here would start on http:, as the HTTP chain does).
    assert.isNotEmpty(requests.responses.httpsRedirects);
    assert.equal("https:", requests.responses.httpsRedirects[0]?.url.protocol);
    assert.equal(
      "text/html",
      requests.responses.auto.headers["content-type"].slice(0, 9)
    );
    assert.equal(200, requests.responses.auto.status);
    assert.equal(
      "https://developer.mozilla.org/en-US/",
      requests.responses.httpRedirects.at(-1)?.url.href
    );
  });

  it(
    "test retrieve non-existent domain",
    { timeout: 10_000 },
    async function () {
      const domain =
        Array.from({ length: 223 })
          .fill(0)
          .map(() => String.fromCodePoint(Math.floor(Math.random() * 26) + 97))
          .join("") + ".net";
      const site = Site.fromSiteString(domain);
      const requests = await retrieve(site);
      assert.isNull(requests.responses.auto);
      assert.isNull(requests.responses.cors);
      assert.isNull(requests.responses.http);
      assert.isNull(requests.responses.https);
      assert.isNotNull(requests.session);
      assert.isNull(requests.session.response);
      assert.equal(domain, requests.site.hostname);
      assert.deepEqual(new Resources(), requests.resources);
    }
  );

  it(
    "keeps the final page URL after a certificate retry and auxiliary requests",
    { timeout: 6000 },
    async () => {
      const httpServer = http.createServer(handler);
      const httpsServer = https.createServer(
        {
          key: fixture("expired-cert-key.pem"),
          cert: fixture("expired-cert.pem"),
        },
        (req, res) => {
          if (req.url === "/") {
            res.writeHead(302, {
              Location: `http://localhost:${listeningPort(httpServer)}/page`,
            });
            res.end();
          } else {
            handler(req, res);
          }
        }
      );
      await listen(httpServer, httpsServer);
      try {
        const requestedUrl = new URL(
          `https://localhost:${listeningPort(httpsServer)}/`
        );
        const finalUrl = new URL(
          `http://localhost:${listeningPort(httpServer)}/page`
        );
        const session = await Session.fromUrl(requestedUrl);
        assert.equal(session.response?.status, 200);
        assert.isFalse(session.response?.verified);
        assert.equal(session.finalUrl.href, finalUrl.href);
        const expectedHistory = [
          { url: requestedUrl, status: 302 },
          { url: finalUrl, status: 200 },
        ];
        assert.deepEqual(session.redirectHistory, expectedHistory);

        const robots = await session.get({ path: "/robots.txt" });
        assert.equal(robots?.status, 200);
        const cors = await session.options({ url: session.finalUrl.href });
        assert.equal(cors?.status, 200);
        assert.deepEqual(session.redirectHistory, expectedHistory);
        assert.equal(session.finalUrl.href, finalUrl.href);
      } finally {
        await close(httpServer, httpsServer);
      }
    }
  );

  it("test_retrieve_invalid_cert", { timeout: 6000 }, async function () {
    const httpsServer = https.createServer(
      {
        key: fixture("expired-cert-key.pem"),
        cert: fixture("expired-cert.pem"),
      },
      handler
    );
    const httpServer = http.createServer(handler);
    await listen(httpsServer, httpServer);
    try {
      // `Site.fromSiteString()` rejects dotless hostnames.
      const site = new Site("localhost", listeningPort(httpsServer), "/");
      const reqs = await retrieve(site, {
        httpPort: listeningPort(httpServer),
      });
      assert.isNotNull(reqs.responses.auto);
      assert.equal(reqs.responses.auto.status, 200);
      assert.isFalse(reqs.responses.auto.verified);
      assert.equal(reqs.responses.http?.status, 200);
    } finally {
      await close(httpsServer, httpServer);
    }
  });
});
