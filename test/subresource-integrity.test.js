import { beforeEach, describe, it } from "node:test";

import { assert } from "chai";

import { subresourceIntegrityTest } from "../src/analyzer/tests/subresource-integrity.js";
import { Session } from "../src/retriever/session.js";
import { Expectation } from "../src/types.js";

import { emptyRequests } from "./helpers.js";

describe("Subresource Integrity", () => {
  /** @type {import("../src/types.js").Requests} */
  let reqs;
  beforeEach(() => {
    reqs = emptyRequests("test_content_sri_no_scripts.html");
  });

  it("checks for no scripts", function () {
    reqs = emptyRequests("test_content_sri_no_scripts.html");
    const result = subresourceIntegrityTest(reqs);
    assert.equal(result.result, "sri-not-implemented-but-no-scripts-loaded");
  });

  it("checks for not html", function () {
    reqs.resources.path = `{"foo": "bar"}`;
    assert.isNotNull(reqs.responses.auto);
    reqs.responses.auto.headers["content-type"] = "application/json";
    const result = subresourceIntegrityTest(reqs);
    assert.equal(result.result, Expectation.SriNotImplementedResponseNotHtml);
    assert.isTrue(result.pass);
  });

  it("checks for same origin", function () {
    // On the same origin with relative path
    reqs = emptyRequests("test_content_sri_sameorigin_relative.html");
    let result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);

    // On the same origin, but without a protocol
    reqs = emptyRequests("test_content_sri_sameorigin_noproto.html");
    result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);

    // On the same origin, but with https:// specified
    reqs = emptyRequests("test_content_sri_sameorigin_https.html");
    result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);

    // And the same, but with a 404 status code
    assert.isNotNull(reqs.responses.auto);
    reqs.responses.auto.status = 404;
    result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);

    // On the same origin, with the scheme's default port specified
    reqs = emptyRequests("test_content_sri_sameorigin_default_port.html");
    result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);
  });

  for (const { name, file } of [
    {
      name: "skips a src that fails to resolve instead of crashing",
      file: "test_content_sri_malformed_src.html",
    },
    {
      name: "skips a src that is not loaded over HTTP(S)",
      file: "test_content_sri_data_url.html",
    },
  ]) {
    it(name, function () {
      reqs = emptyRequests(file);
      const result = subresourceIntegrityTest(reqs);
      assert.equal(
        result.result,
        Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
      );
      assert.isTrue(result.pass);
    });
  }

  it("scores no scripts without a session to resolve them against", function () {
    reqs = emptyRequests("test_content_sri_notimpl_external_noproto.html");
    reqs.session = null;
    const result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButNoScriptsLoaded
    );
  });

  for (const { name, file, expected } of [
    {
      name: "treats a different scheme as a distinct origin",
      file: "test_content_sri_cross_origin_scheme.html",
      expected:
        Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
    },
    {
      name: "treats a different port as a distinct origin",
      file: "test_content_sri_cross_origin_port.html",
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
    },
    {
      name: "treats a different subdomain as a distinct origin",
      file: "test_content_sri_cross_origin_subdomain.html",
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
    },
    {
      name: "scores a cross-origin protocol-relative script as foreign",
      file: "test_content_sri_cross_origin_noproto.html",
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
    },
  ]) {
    it(name, function () {
      reqs = emptyRequests(file);
      const result = subresourceIntegrityTest(reqs);
      assert.equal(result.result, expected);
      assert.isFalse(result.pass);
    });
  }

  for (const src of [
    "//cdn.example.com/foo.js",
    " //cdn.example.com/foo.js",
    "///cdn.example.com/foo.js",
    String.raw`\\cdn.example.com/foo.js`,
  ]) {
    it(`detects ${JSON.stringify(src)} as protocol-relative`, function () {
      reqs = emptyRequests();
      reqs.resources.path = `<script src="${src}"></script>`;
      reqs.responses.httpRedirects = [
        { url: new URL("http://mozilla.org/"), status: 200 },
      ];
      const result = subresourceIntegrityTest(reqs);
      assert.equal(
        result.result,
        Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely
      );
      assert.isFalse(result.pass);
    });
  }

  it("derives the base origin from the final redirect", function () {
    // The www.mozilla.org script is foreign against the requested
    // mozilla.org origin, but same-origin once the page redirects to
    // www.mozilla.org, as the base origin follows the final served URL.
    reqs = emptyRequests("test_content_sri_www_subdomain.html");
    assert.isNotNull(reqs.session);
    reqs.session.redirectHistory = [
      { url: new URL("https://www.mozilla.org/"), status: 200 },
    ];
    const result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin
    );
    assert.isTrue(result.pass);
  });

  it("checks if implemented with external scripts and https", function () {
    // load from a remote site
    reqs = emptyRequests("test_content_sri_impl_external_https1.html");
    let result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriImplementedAndExternalScriptsLoadedSecurely
    );
    assert.isTrue(result.pass);

    // load from an intranet / localhost
    reqs = emptyRequests("test_content_sri_impl_external_https2.html");
    result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriImplementedAndExternalScriptsLoadedSecurely
    );
    assert.isTrue(result.pass);
  });

  for (const { name, file, expected } of [
    {
      name: "grants the bonus when all same-origin scripts use SRI",
      file: "test_content_sri_impl_sameorigin.html",
      expected: Expectation.SriImplementedAndAllScriptsLoadedSecurely,
    },
    {
      name: "withholds the bonus when only some same-origin scripts use SRI",
      file: "test_content_sri_impl_sameorigin_partial.html",
      expected:
        Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin,
    },
    {
      name: "reports external scripts when same-origin and external scripts use SRI",
      file: "test_content_sri_impl_sameorigin_and_external.html",
      expected: Expectation.SriImplementedAndExternalScriptsLoadedSecurely,
    },
  ]) {
    it(name, function () {
      reqs = emptyRequests(file);
      const result = subresourceIntegrityTest(reqs);
      assert.equal(result.result, expected);
      assert.isTrue(result.pass);
    });
  }

  it("checks if not implemented with external scripts and https", function () {
    reqs = emptyRequests("test_content_sri_notimpl_external_https.html");
    let result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedButExternalScriptsLoadedSecurely
    );
    assert.isFalse(result.pass);
  });

  it("checks if implemented with external scripts and http", function () {
    reqs = emptyRequests("test_content_sri_impl_external_http.html");
    let result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriImplementedButExternalScriptsNotLoadedSecurely
    );
    assert.isFalse(result.pass);
  });

  const IMPL = "test_content_sri_impl_external_noproto.html";
  const NOT_IMPL = "test_content_sri_notimpl_external_noproto.html";
  const HTTP_ONLY = [{ url: new URL("http://mozilla.org/"), status: 200 }];
  const HTTP_PAGE = "http://mozilla.org/";

  for (const { name, file, page, http, httpRedirects, expected, pass } of [
    {
      name: "with SRI, HTTP redirecting to HTTPS",
      file: IMPL,
      expected: Expectation.SriImplementedAndExternalScriptsLoadedSecurely,
      pass: true,
    },
    {
      name: "with SRI, HTTP not redirecting to HTTPS",
      file: IMPL,
      httpRedirects: HTTP_ONLY,
      expected: Expectation.SriImplementedButExternalScriptsNotLoadedSecurely,
      pass: false,
    },
    {
      name: "without SRI, HTTP redirecting to HTTPS",
      file: NOT_IMPL,
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
      pass: false,
    },
    {
      name: "without SRI, HTTP not redirecting to HTTPS",
      file: NOT_IMPL,
      httpRedirects: HTTP_ONLY,
      expected:
        Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
      pass: false,
    },
    {
      name: "without SRI, no HTTP server",
      file: NOT_IMPL,
      http: null,
      httpRedirects: [],
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
      pass: false,
    },
    {
      // The intermediate HTTP hop is penalized by the redirection test instead.
      name: "without SRI, HTTP redirecting to HTTPS via an HTTP hop",
      file: NOT_IMPL,
      httpRedirects: [
        { url: new URL("http://mozilla.org/"), status: 301 },
        { url: new URL("http://www.mozilla.org/"), status: 301 },
        { url: new URL("https://www.mozilla.org/"), status: 200 },
      ],
      expected: Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
      pass: false,
    },
    {
      name: "without SRI, on a page served over HTTP",
      file: NOT_IMPL,
      page: HTTP_PAGE,
      httpRedirects: HTTP_ONLY,
      expected:
        Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
      pass: false,
    },
    {
      name: "without SRI, on a page served over HTTP although HTTP redirects to HTTPS",
      file: NOT_IMPL,
      page: HTTP_PAGE,
      expected:
        Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
      pass: false,
    },
  ]) {
    it(`scores protocol-relative external scripts ${name}`, function () {
      reqs = emptyRequests(file);
      if (page) {
        reqs.session = new Session(new URL(page));
      }
      if (http !== undefined) {
        reqs.responses.http = http;
      }
      if (httpRedirects) {
        reqs.responses.httpRedirects = httpRedirects;
      }
      const result = subresourceIntegrityTest(reqs);
      assert.equal(result.result, expected);
      assert.equal(result.pass, pass);
    });
  }

  for (const { name, html, page, httpRedirects, expected } of [
    {
      name: "without SRI, on a page served over HTTP",
      html: `<script src="//mozilla.org/static/js/foo.js"></script>`,
      page: HTTP_PAGE,
      httpRedirects: HTTP_ONLY,
      expected:
        Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin,
    },
    {
      name: "with SRI, HTTP not redirecting to HTTPS",
      html: `<script src="//mozilla.org/static/js/foo.js" integrity="sha384-zTm/dblzLXQNp3CgY+hfaC/WJ6h4XtNrePh2CW2+rO9GPuNiPb9jmthvAL+oI/dQ"></script>`,
      httpRedirects: HTTP_ONLY,
      expected: Expectation.SriImplementedAndAllScriptsLoadedSecurely,
    },
  ]) {
    it(`scores protocol-relative same-origin scripts ${name}`, function () {
      reqs = emptyRequests();
      reqs.resources.path = html;
      if (page) {
        reqs.session = new Session(new URL(page));
      }
      if (httpRedirects) {
        reqs.responses.httpRedirects = httpRedirects;
      }
      const result = subresourceIntegrityTest(reqs);
      assert.equal(result.result, expected);
      assert.isTrue(result.pass);
    });
  }

  it("checks if not implemented with external scripts and http", function () {
    reqs = emptyRequests("test_content_sri_notimpl_external_http.html");
    let result = subresourceIntegrityTest(reqs);
    assert.equal(
      result.result,
      Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely
    );
    assert.isFalse(result.pass);
  });
});
