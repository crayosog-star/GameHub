'use strict';
// Minimal parser for Valve's KeyValues text format (libraryfolders.vdf, appmanifest_*.acf, loginusers.vdf).
function parseVdf(text) {
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[2]) tokens.push(m[2]);
    else tokens.push({ s: m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)) });
  }
  let i = 0;
  function block() {
    const obj = {};
    while (i < tokens.length) {
      const t = tokens[i];
      if (t === '}') { i++; return obj; }
      if (typeof t === 'string') { i++; continue; }
      const key = t.s; i++;
      const v = tokens[i];
      if (v === '{') { i++; obj[key] = block(); }
      else if (v && typeof v === 'object') { obj[key] = v.s; i++; }
    }
    return obj;
  }
  return block();
}
module.exports = { parseVdf };
