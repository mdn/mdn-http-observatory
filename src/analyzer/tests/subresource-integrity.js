import { CONTENT_TYPE } from "../../headers.js";
import { BaseOutput, Expectation, HTML_TYPES } from "../../types.js";
import { collectElements, getAttribute } from "../../utils/html-parser.js";
import { getFirstHttpHeader, onlyIfWorse } from "../utils.js";

/** @import { Requests } from "../../types.js" */

export class SubresourceIntegrityOutput extends BaseOutput {
  /** @type {import("../../types.js").ScriptMap} */
  data;
  static name = "subresource-integrity";
  static title = "Subresource Integrity";
  static possibleResults = [
    Expectation.SriImplementedAndAllScriptsLoadedSecurely,
    Expectation.SriImplementedAndExternalScriptsLoadedSecurely,
    Expectation.SriNotImplementedResponseNotHtml,
    Expectation.SriNotImplementedButNoScriptsLoaded,
    Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin,
    Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
    Expectation.SriImplementedButExternalScriptsNotLoadedSecurely,
    Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
  ];

  /**
   *
   * @param {Expectation} expectation
   */
  constructor(expectation) {
    super(expectation);
    this.data = {};
  }
}

/**
 *
 * @param {Requests} requests
 * @param {Expectation} expectation
 * @returns {SubresourceIntegrityOutput}
 */
export function subresourceIntegrityTest(
  requests,
  expectation = Expectation.SriImplementedAndExternalScriptsLoadedSecurely
) {
  const output = new SubresourceIntegrityOutput(expectation);
  const goodness = [
    Expectation.SriImplementedAndAllScriptsLoadedSecurely,
    Expectation.SriImplementedAndExternalScriptsLoadedSecurely,
    Expectation.SriImplementedButExternalScriptsNotLoadedSecurely,
    Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
    Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
    Expectation.SriNotImplementedResponseNotHtml,
  ];

  const resp = requests.responses.auto;
  const session = requests.session;

  // Without a session there is no base URL to resolve a src against.
  if (!resp || !session) {
    output.result = Expectation.SriNotImplementedButNoScriptsLoaded;
    return output;
  }

  const mime = (getFirstHttpHeader(resp, CONTENT_TYPE) ?? "").split(";", 1)[0];
  if (mime && !HTML_TYPES.has(mime)) {
    // If the content isn't HTML, there's no scripts to load; this is okay
    output.result = Expectation.SriNotImplementedResponseNotHtml;
  } else {
    // Parse the HTML and collect script tags
    let scripts;
    try {
      scripts = collectElements(requests.resources.path || "", "script");
    } catch {
      // severe parser error
      output.result = Expectation.HtmlNotParseable;
      return output;
    }
    const baseUrl = session.finalUrl;
    const baseOrigin = baseUrl.origin;

    // A copy of the page URL under http: a src that resolves to another scheme
    // against it than against the page inherits the page scheme. Only matters
    // on an HTTPS page, as an inherited http: scheme is insecure anyway.
    const httpBaseUrl = new URL(baseUrl);
    httpBaseUrl.protocol = "http:";

    let scriptsOnForeignOrigin = false;
    let scriptsOnSameOrigin = false;
    let allSameOriginScriptsUseSri = true;

    // Whether an HTTP visitor ends up on HTTPS, so that a protocol-relative src
    // loads over HTTPS. Intermediate HTTP hops are left to the redirection test.
    const httpRedirects = requests.responses.httpRedirects;
    const httpEnforcesHttps =
      !requests.responses.http ||
      httpRedirects.at(-1)?.url.protocol === "https:";

    for (const script of scripts) {
      const scriptSrc = getAttribute(script, "src");
      if (!scriptSrc) {
        continue;
      }

      const integrity = getAttribute(script, "integrity") || null;
      const crossorigin = getAttribute(script, "crossorigin") || null;

      let scriptUrl;
      let inheritsScheme;
      try {
        scriptUrl = new URL(scriptSrc, baseUrl);
        // Covers every protocol-relative form the URL parser accepts
        // (e.g. "///host" or "\\host"), unlike matching a leading "//".
        inheritsScheme =
          new URL(scriptSrc, httpBaseUrl).protocol !== scriptUrl.protocol;
      } catch {
        // Not loadable (e.g. src="//"), and throwing would abort the scan.
        continue;
      }
      // Not fetched over the network (e.g. data: URLs), so nothing to score.
      if (!["http:", "https:"].includes(scriptUrl.protocol)) {
        continue;
      }

      const sameOrigin = scriptUrl.origin === baseOrigin;

      // A cross-origin src that inherits the page scheme (protocol-relative) is
      // only secure when httpEnforcesHttps as well.
      const secureScheme =
        scriptUrl.protocol === "https:" &&
        (sameOrigin || !inheritsScheme || httpEnforcesHttps);

      // Record and score cross-origin scripts; same-origin ones are trusted.
      if (!sameOrigin) {
        scriptsOnForeignOrigin = true;
        output.data[scriptSrc] = { crossorigin, integrity };

        if (integrity && !secureScheme) {
          output.result = onlyIfWorse(
            Expectation.SriImplementedButExternalScriptsNotLoadedSecurely,
            output.result,
            goodness
          );
        } else if (!integrity && secureScheme) {
          output.result = onlyIfWorse(
            Expectation.SriNotImplementedButExternalScriptsLoadedSecurely,
            output.result,
            goodness
          );
        } else if (!integrity && !secureScheme) {
          output.result = onlyIfWorse(
            Expectation.SriNotImplementedAndExternalScriptsNotLoadedSecurely,
            output.result,
            goodness
          );
        }
      } else {
        scriptsOnSameOrigin = true;
        if (!integrity || !secureScheme) {
          allSameOriginScriptsUseSri = false;
        }
      }
    }

    if (scripts.length === 0) {
      output.result = Expectation.SriNotImplementedButNoScriptsLoaded;
    } else {
      if (!output.result) {
        if (scriptsOnForeignOrigin) {
          output.result =
            Expectation.SriImplementedAndExternalScriptsLoadedSecurely;
        } else if (scriptsOnSameOrigin && allSameOriginScriptsUseSri) {
          // Reward SRI on same-origin scripts too, even if not required.
          output.result = Expectation.SriImplementedAndAllScriptsLoadedSecurely;
        } else {
          output.result =
            Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin;
        }
      }
    }
  }

  // Code defensively on the size of the data
  output.data = JSON.stringify(output.data).length < 32_768 ? output.data : {};
  // Check to see if the test passed or failed
  if (
    [
      Expectation.SriImplementedAndAllScriptsLoadedSecurely,
      Expectation.SriImplementedAndExternalScriptsLoadedSecurely,
      Expectation.SriNotImplementedResponseNotHtml,
      Expectation.SriNotImplementedButAllScriptsLoadedFromSecureOrigin,
      Expectation.SriNotImplementedButNoScriptsLoaded,
      expectation,
    ].includes(output.result)
  ) {
    output.pass = true;
  }
  return output;
}
