// reachable[i] means the tokens processed so far match the first i items.
// A star extends matches forward. Other tokens consume exactly one item,
// so update backwards to avoid consuming the same token twice.
/**
 * @param {string[]} items
 * @param {string[]} tokens
 * @param {"*"|"**"} star
 * @param {(value:string, token:string)=>boolean} accepts
 * @param {boolean} [prefix]
 */
function matches(items, tokens, star, accepts, prefix = false) {
  const reachable = new Uint8Array(items.length + 1);
  reachable[0] = 1;
  for (const token of tokens) {
    if (token === star) {
      for (let i = 0; i < items.length; i++) {
        if (reachable[i] && (star === "*" || !items[i]?.startsWith("."))) reachable[i + 1] = 1;
      }
    } else {
      for (let i = items.length; i > 0; i--) {
        reachable[i] = reachable[i - 1] && accepts(items[i - 1] ?? "", token) ? 1 : 0;
      }
      reachable[0] = 0;
    }
  }
  return prefix ? reachable.includes(1) : reachable[items.length] === 1;
}

/** @param {string} glob @param {number} start */
function classEnd(glob, start) {
  let i = start + 1;
  if (glob[i] === "!" || glob[i] === "^") i++;
  // A closing bracket in the first member position is a literal.
  if (glob[i] === "]") i++;
  for (; i < glob.length; i++) {
    if (glob[i] === "\\") i++;
    else if (glob[i] === "]") return i;
  }
  return -1;
}

/** @param {string} char @param {string} token */
function matchesChar(char, token) {
  if (token.length === 1) return token === "?" || char === token;
  if (token.startsWith("\\")) return char === token[1];
  const negate = token[1] === "!" || token[1] === "^";
  for (let i = negate ? 2 : 1; i < token.length - 1; i++) {
    if (token[i] === "\\") i++;
    const first = token.charAt(i);
    if (token[i + 1] === "-" && i + 3 < token.length) {
      i += 2;
      if (token[i] === "\\") i++;
      if (first <= char && char <= token.charAt(i)) return !negate;
    } else if (char === first) return !negate;
  }
  return negate;
}

/** @param {string} name @param {string} glob */
function matchesName(name, glob) {
  if (!/[?*\\[]/.test(glob)) return name === glob;
  if (name === "." || name === "..") return false;
  if (name.startsWith(".") && !glob.startsWith(".") && !glob.startsWith("\\.")) return false;
  const tokens = [];
  let canCloseClass = true;
  for (let i = 0; i < glob.length; i++) {
    const start = i;
    if (glob[i] === "\\" && i + 1 < glob.length) i++;
    else if (glob[i] === "[" && canCloseClass) {
      const end = classEnd(glob, i);
      // A failed scan already checked every remaining unescaped bracket.
      if (end === -1) canCloseClass = false;
      else i = end;
    } else if (glob[i] === "*" && tokens.at(-1) === "*") continue;
    tokens.push(glob.slice(start, i + 1));
  }
  return matches(name.split(""), tokens, "*", matchesChar);
}

/** @param {string} path @param {string} pattern */
export function matchesPattern(path, pattern) {
  const directory = pattern.endsWith("/");
  const glob = directory ? pattern.slice(0, -1) : pattern;
  const parts = path.split("/");
  if (!glob.includes("/") && glob !== "**") {
    const name = parts.pop() ?? "";
    return directory ? parts.some((dir) => matchesName(dir, glob)) : matchesName(name, glob);
  }
  if (directory) parts.pop();
  const segments = glob.split("/");
  // A terminal slash followed by ** requires a descendant.
  if (segments.at(-1) === "**") segments.push("*");
  return matches(parts, segments, "**", matchesName, directory && glob !== "**");
}
