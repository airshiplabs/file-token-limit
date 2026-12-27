/** @param {string} value */
export function escapeWorkflowCommandValue(value) {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

/** @param {string} value */
export function escapeWorkflowCommandProperty(value) {
  return escapeWorkflowCommandValue(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

/**
 * @param {readonly import("./index.js").Violation[]} errors
 * @param {import("./index.js").Format} [format]
 */
export function formatErrors(errors, format = "text") {
  if (format === "json") return JSON.stringify(errors);
  if (format !== "text" && format !== "github") throw new Error("Expected text, json or github");
  return errors
    .map(({ path, bytes, maximum }) => {
      const message = "has " + bytes + " bytes. Reduce to " + maximum + " or fewer.";
      if (format === "github")
        return (
          "::error file=" +
          escapeWorkflowCommandProperty(path) +
          "::" +
          escapeWorkflowCommandValue("File " + message)
        );
      return JSON.stringify(path) + " " + message;
    })
    .join("\n");
}

/** @param {string} [tokens] */
export function byteLimit(tokens = "5000") {
  const bytes = Number(tokens) * 4;
  if (!/^[1-9]\d*$/.test(tokens) || !Number.isSafeInteger(bytes))
    throw new Error("Expected a positive integer token limit within the safe byte range");
  return bytes;
}
