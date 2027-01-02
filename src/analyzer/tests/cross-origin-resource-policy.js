import { CROSS_ORIGIN_RESOURCE_POLICY } from "../../headers.js";
import { BaseOutput, Expectation } from "../../types.js";
import { getHttpHeaders } from "../utils.js";

/** @import { Requests } from "../../types.js" */

export class CrossOriginResourcePolicyOutput extends BaseOutput {
  /** @type {string | null} */
  data = null;
  http = false;
  // Retained for API compatibility: CORP cannot be delivered via meta.
  meta = false;
  static name = "cross-origin-resource-policy";
  static title = "Cross Origin Resource Policy";
  static possibleResults = [
    Expectation.CrossOriginResourcePolicyNotImplemented,
    Expectation.CrossOriginResourcePolicyImplementedWithSameOrigin,
    Expectation.CrossOriginResourcePolicyImplementedWithSameSite,
    Expectation.CrossOriginResourcePolicyImplementedWithCrossOrigin,
    Expectation.CrossOriginResourcePolicyHeaderInvalid,
  ];
}

/**
 *
 * @param {Requests} requests
 * @param {Expectation} expectation
 * @returns {CrossOriginResourcePolicyOutput}
 */
export function crossOriginResourcePolicyTest(
  requests,
  expectation = Expectation.CrossOriginResourcePolicyImplementedWithSameSite
) {
  const output = new CrossOriginResourcePolicyOutput(expectation);
  output.result = Expectation.CrossOriginResourcePolicyNotImplemented;

  const resp = requests.responses.auto;
  if (!resp) {
    return output;
  }

  const httpHeaders = getHttpHeaders(resp, CROSS_ORIGIN_RESOURCE_POLICY);
  const httpHeader = httpHeaders.join(", ");
  // CORP is an HTTP response header; it has no http-equiv meta form.
  output.http = !!httpHeader;
  const corpHeader = httpHeader.slice(0, 256).trim().toLowerCase();

  if (corpHeader) {
    output.data = corpHeader;
    switch (corpHeader) {
      case "same-site": {
        output.result =
          Expectation.CrossOriginResourcePolicyImplementedWithSameSite;

        break;
      }
      case "same-origin": {
        output.result =
          Expectation.CrossOriginResourcePolicyImplementedWithSameOrigin;

        break;
      }
      case "cross-origin": {
        output.result =
          Expectation.CrossOriginResourcePolicyImplementedWithCrossOrigin;

        break;
      }
      default: {
        output.result = Expectation.CrossOriginResourcePolicyHeaderInvalid;
      }
    }
  }

  // Check to see if the test passed or failed
  output.pass = [
    expectation,
    Expectation.CrossOriginResourcePolicyNotImplemented,
    Expectation.CrossOriginResourcePolicyImplementedWithSameSite,
    Expectation.CrossOriginResourcePolicyImplementedWithSameOrigin,
    Expectation.CrossOriginResourcePolicyImplementedWithCrossOrigin,
  ].includes(output.result ?? "");

  return output;
}
