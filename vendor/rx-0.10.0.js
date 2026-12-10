// rx.ts
var INDEX_THRESHOLD = 16;
var STRING_CHAIN_THRESHOLD = 24;
var STRING_CHAIN_DELIMITER = "/.";
var DEDUP_COMPLEXITY_LIMIT = 32;
var TAG_COMMA = 44;
var TAG_DOT = 46;
var TAG_COLON = 58;
var TAG_SEMI = 59;
var TAG_HASH = 35;
var TAG_CARET = 94;
var TAG_PLUS = 43;
var TAG_STAR = 42;
function tune(options) {
  if (options.indexThreshold !== undefined)
    INDEX_THRESHOLD = options.indexThreshold;
  if (options.stringChainThreshold !== undefined)
    STRING_CHAIN_THRESHOLD = options.stringChainThreshold;
  if (options.stringChainDelimiter !== undefined)
    STRING_CHAIN_DELIMITER = options.stringChainDelimiter;
  if (options.dedupComplexityLimit !== undefined)
    DEDUP_COMPLEXITY_LIMIT = options.dedupComplexityLimit;
}
var b64chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
var b64decodeTable = new Uint8Array(256).fill(255);
var b64encodeTable = new Uint8Array(64);
for (let i = 0;i < 64; i++) {
  const code = b64chars.charCodeAt(i);
  b64decodeTable[code] = i;
  b64encodeTable[i] = code;
}
function isB64(byte) {
  return b64decodeTable[byte] !== 255;
}
function b64Stringify(num) {
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error(`Cannot stringify ${num} as base64`);
  }
  let result = "";
  while (num > 0) {
    result = b64chars[num % 64] + result;
    num = Math.floor(num / 64);
  }
  return result;
}
function b64Parse(str) {
  let result = 0;
  for (let i = 0;i < str.length; i++) {
    const digit = b64decodeTable[str.charCodeAt(i)];
    if (digit === 255) {
      throw new Error(`Invalid base64 character: ${str[i]}`);
    }
    result = result * 64 + digit;
  }
  return result;
}
function b64Read(data, left, right) {
  let result = 0;
  for (let i = left;i < right; i++) {
    const digit = b64decodeTable[data[i]];
    if (digit === 255) {
      throw new Error(`Invalid base64 character code: ${data[i]}`);
    }
    result = result * 64 + digit;
  }
  return result;
}
function b64Sizeof(num) {
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error(`Cannot calculate size of ${num} as base64`);
  }
  return Math.ceil(Math.log(num + 1) / Math.log(64));
}
function b64Write(data, left, right, num) {
  let offset = right - 1;
  while (offset >= left) {
    data[offset--] = b64encodeTable[num % 64];
    num = Math.floor(num / 64);
  }
  if (num > 0) {
    throw new Error(`Cannot write ${num} as base64`);
  }
}
function toZigZag(num) {
  if (num >= -2147483648 && num <= 2147483647) {
    return (num << 1 ^ num >> 31) >>> 0;
  }
  return num < 0 ? num * -2 - 1 : num * 2;
}
function fromZigZag(num) {
  if (num <= 4294967295) {
    return num >>> 1 ^ -(num & 1);
  }
  return num % 2 === 0 ? num / 2 : (num + 1) / -2;
}
var textEncoder = new TextEncoder;
var textDecoder = new TextDecoder;
var ENCODE_DEFAULTS = {
  refs: {}
};
function trimZeroes(str) {
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 48)
    end--;
  const trimmed = end === str.length ? str : str.substring(0, end);
  return [parseInt(trimmed, 10), str.length - end];
}
function splitNumber(val) {
  if (Number.isInteger(val)) {
    if (Math.abs(val) < 10)
      return [val, 0];
    if (Math.abs(val) < 999999999999999900000)
      return trimZeroes(val.toString());
  }
  const decStr = val.toPrecision(14).match(/^([-+]?\d+)(?:\.(\d+))?$/);
  if (decStr) {
    const b1 = parseInt((decStr[1] ?? "") + (decStr[2] ?? ""), 10);
    const e1 = -(decStr[2]?.length ?? 0);
    if (e1 === 0)
      return [b1, 0];
    const [b2, e2] = splitNumber(b1);
    return [b2, e1 + e2];
  }
  const sciStr = val.toExponential(14).match(/^([+-]?\d+)(?:\.(\d+))?(?:e([+-]?\d+))$/);
  if (sciStr) {
    const e1 = -(sciStr[2]?.length ?? 0);
    const e2 = parseInt(sciStr[3] ?? "0", 10);
    const [b1, e3] = trimZeroes(sciStr[1] + (sciStr[2] ?? ""));
    return [b1, e1 + e2 + e3];
  }
  throw new Error(`Invalid number format: ${val}`);
}
function utf8Sort(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0;i < len; ) {
    const cpA = a.codePointAt(i) ?? 0;
    const cpB = b.codePointAt(i) ?? 0;
    if (cpA !== cpB)
      return cpA - cpB;
    i += cpA > 65535 ? 2 : 1;
  }
  return a.length - b.length;
}
var KeyMap = new WeakMap;
function makeKey(rootVal) {
  if (rootVal === null || rootVal === undefined)
    return String(rootVal);
  switch (typeof rootVal) {
    case "string":
      return '"' + rootVal;
    case "number":
    case "boolean":
    case "bigint":
      return String(rootVal);
    case "object": {
      let key = KeyMap.get(rootVal);
      if (!key) {
        key = JSON.stringify(rootVal);
        KeyMap.set(rootVal, key);
      }
      return key;
    }
    default:
      return rootVal;
  }
}
function stringify(value, options) {
  const { onChunk, ...rest } = options ?? {};
  if (onChunk) {
    encode(value, {
      ...rest,
      onChunk: (chunk, offset) => onChunk(textDecoder.decode(chunk), offset)
    });
    return;
  }
  return textDecoder.decode(encode(value, rest));
}
function encode(rootValue, options) {
  const opts = { ...ENCODE_DEFAULTS, ...options };
  const indexThreshold = opts.indexThreshold ?? INDEX_THRESHOLD;
  const chainThreshold = opts.stringChainThreshold ?? STRING_CHAIN_THRESHOLD;
  const chainDelimiter = opts.stringChainDelimiter ?? STRING_CHAIN_DELIMITER;
  const chainDelimSet = new Uint8Array(128);
  for (let i = 0;i < chainDelimiter.length; i++)
    chainDelimSet[chainDelimiter.charCodeAt(i)] = 1;
  const refs = new Map;
  for (const [key, val] of Object.entries({ ...opts.refs })) {
    refs.set(makeKey(val), key);
  }
  const COST_BASE = 1 << 20;
  const seen = new Map;
  const seenBig = new Map;
  const SCHEMA_OFFSET = Symbol();
  const schemaTrie = Object.create(null);
  function schemaUpsert(keys) {
    let node = schemaTrie;
    for (let i = 0;i < keys.length; i++) {
      node = node[keys[i]] ??= Object.create(null);
    }
    return node;
  }
  const CHUNK_SIZE = opts.chunkSize ?? 65536;
  const onChunk = opts.onChunk;
  const parts = onChunk ? [] : [];
  let buf = new Uint8Array(CHUNK_SIZE);
  let pos = 0;
  let off = 0;
  function flush() {
    if (off === 0)
      return;
    const chunk = buf.subarray(0, off);
    if (onChunk)
      onChunk(chunk, pos - off);
    else
      parts.push(chunk);
    buf = new Uint8Array(CHUNK_SIZE);
    off = 0;
  }
  function ensureCapacity(needed) {
    if (off + needed <= buf.length)
      return;
    flush();
    if (needed > CHUNK_SIZE)
      buf = new Uint8Array(needed);
  }
  function pushASCII(str) {
    const len = str.length;
    ensureCapacity(len);
    for (let i = 0;i < len; i++) {
      buf[off + i] = str.charCodeAt(i);
    }
    pos += len;
    off += len;
    return pos;
  }
  function b64Width(num) {
    if (num < 64)
      return num === 0 ? 0 : 1;
    if (num < 4096)
      return 2;
    if (num < 262144)
      return 3;
    if (num < 16777216)
      return 4;
    if (num < 1073741824)
      return 5;
    let w = 5;
    num = Math.floor(num / 1073741824);
    while (num > 0) {
      w++;
      num = Math.floor(num / 64);
    }
    return w;
  }
  function emitUnsigned(tag, value) {
    if (value < 64) {
      ensureCapacity(2);
      buf[off] = tag;
      if (value === 0) {
        pos += 1;
        off += 1;
      } else {
        buf[off + 1] = b64encodeTable[value];
        pos += 2;
        off += 2;
      }
      return pos;
    }
    const w = b64Width(value);
    ensureCapacity(w + 1);
    buf[off] = tag;
    for (let i = w;i >= 1; i--) {
      buf[off + i] = b64encodeTable[value % 64];
      value = Math.trunc(value / 64);
    }
    pos += w + 1;
    off += w + 1;
    return pos;
  }
  function emitSigned(tag, value) {
    return emitUnsigned(tag, toZigZag(value));
  }
  for (const [key, val] of Object.entries(opts.refs)) {
    if (typeof val === "object" && val !== null) {
      const schemaKeys = Array.isArray(val) ? val : Object.keys(val);
      schemaUpsert(schemaKeys)[SCHEMA_OFFSET] = key;
    }
  }
  const knownPrefixes = chainDelimiter ? new Set : undefined;
  const prefixLengths = chainDelimiter ? new Set : undefined;
  const hasRefs = refs.size > 0;
  const complexityLimit = opts.dedupComplexityLimit ?? DEDUP_COMPLEXITY_LIMIT;
  const simpleValues = new WeakSet;
  (function prescan(val) {
    if (typeof val !== "object" || val === null)
      return 1;
    if (simpleValues.has(val))
      return 1;
    let c = 1;
    if (Array.isArray(val)) {
      for (let i = 0;i < val.length; i++)
        c += prescan(val[i]);
    } else {
      const keys = Object.keys(val);
      for (let i = 0;i < keys.length; i++)
        c += 1 + prescan(val[keys[i]]);
    }
    if (c < complexityLimit)
      simpleValues.add(val);
    return c;
  })(rootValue);
  writeAny(rootValue);
  flush();
  if (onChunk)
    return;
  const output = new Uint8Array(pos);
  let outOff = 0;
  for (const part of parts) {
    output.set(part, outOff);
    outOff += part.byteLength;
  }
  return output;
  function isCheap(value) {
    if (value === null || value === undefined || typeof value === "boolean")
      return true;
    if (typeof value === "number") {
      if (Number.isInteger(value) && value >= -2048 && value <= 2048)
        return true;
      return false;
    }
    if (typeof value === "string") {
      return value.length <= 1;
    }
    return false;
  }
  function tryDedup(key) {
    const packed = seen.get(key);
    if (packed === undefined)
      return false;
    const offset = Math.floor(packed / COST_BASE);
    let seenCost = packed - offset * COST_BASE;
    if (seenCost === 0)
      seenCost = seenBig.get(key) ?? 0;
    const delta = pos - offset;
    if (b64Width(delta) + 1 < seenCost) {
      emitUnsigned(TAG_CARET, delta);
      return true;
    }
    return false;
  }
  function recordDedup(key, before) {
    const cost = pos - before;
    if (cost < COST_BASE) {
      seen.set(key, pos * COST_BASE + cost);
    } else {
      seen.set(key, pos * COST_BASE);
      seenBig.set(key, cost);
    }
  }
  function writeAny(value) {
    if (!hasRefs && isCheap(value))
      return writeAnyInner(value);
    if (hasRefs) {
      const refKey = refs.get(typeof value === "string" ? '"' + value : typeof value === "number" ? String(value) : makeKey(value));
      if (refKey !== undefined)
        return pushASCII(`'${refKey}`);
      if (typeof value !== "string" && typeof value !== "number" && (typeof value !== "object" || value === null))
        return writeAnyInner(value);
    }
    if (typeof value === "string") {
      if (tryDedup(value))
        return pos;
      const before = pos;
      writeString(value);
      recordDedup(value, before);
      return pos;
    }
    if (typeof value === "number") {
      if (tryDedup(value))
        return pos;
      const before = pos;
      writeNumber(value);
      recordDedup(value, before);
      return pos;
    }
    const isArr = Array.isArray(value);
    if (simpleValues.has(value)) {
      const key = JSON.stringify(value);
      if (tryDedup(key))
        return pos;
      const before = pos;
      isArr ? writeArray(value) : writeObject(value);
      recordDedup(key, before);
      return pos;
    }
    return isArr ? writeArray(value) : writeObject(value);
  }
  function writeAnyInner(value) {
    switch (typeof value) {
      case "string":
        return writeString(value);
      case "number":
        return writeNumber(value);
      case "boolean":
        return pushASCII(value ? "'t" : "'f");
      case "undefined":
        return pushASCII("'u");
      case "object":
        if (value === null)
          return pushASCII("'n");
        if (Array.isArray(value))
          return writeArray(value);
        return writeObject(value);
      default:
        throw new TypeError(`Unsupported value type: ${typeof value}`);
    }
  }
  function writeString(value) {
    if (knownPrefixes && value.length > chainThreshold) {
      const vlen = value.length;
      let lastDelim = -1;
      for (let i = vlen - 1;i >= 1; i--) {
        const c = value.charCodeAt(i);
        if (c < 128 && chainDelimSet[c]) {
          lastDelim = i;
          break;
        }
      }
      if (lastDelim > 0) {
        let offset = lastDelim;
        while (offset > 0) {
          if (prefixLengths.has(offset)) {
            const prefix = value.slice(0, offset);
            if (knownPrefixes.has(prefix)) {
              const before = pos;
              writeAny(value.substring(offset));
              writeAny(prefix);
              return emitUnsigned(TAG_DOT, pos - before);
            }
          }
          let prev = -1;
          for (let i = offset - 1;i >= 1; i--) {
            const c = value.charCodeAt(i);
            if (c < 128 && chainDelimSet[c]) {
              prev = i;
              break;
            }
          }
          if (prev <= 0)
            break;
          offset = prev;
        }
        offset = 0;
        while (offset < vlen) {
          let next = -1;
          for (let i = offset + 1;i < vlen; i++) {
            const c = value.charCodeAt(i);
            if (c < 128 && chainDelimSet[c]) {
              next = i;
              break;
            }
          }
          if (next === -1)
            break;
          knownPrefixes.add(value.slice(0, next));
          prefixLengths.add(next);
          offset = next;
        }
      }
    }
    const len = value.length;
    if (len < 128) {
      ensureCapacity(len * 3 + 16);
      let ok = true;
      for (let i = 0;i < len; i++) {
        const c = value.charCodeAt(i);
        if (c > 127) {
          ok = false;
          break;
        }
        buf[off + i] = c;
      }
      if (ok) {
        pos += len;
        off += len;
        return emitUnsigned(TAG_COMMA, len);
      }
      const result = textEncoder.encodeInto(value, buf.subarray(off));
      pos += result.written;
      off += result.written;
      return emitUnsigned(TAG_COMMA, result.written);
    }
    const maxBytes = len * 3;
    ensureCapacity(maxBytes + 16);
    const result = textEncoder.encodeInto(value, buf.subarray(off));
    pos += result.written;
    off += result.written;
    return emitUnsigned(TAG_COMMA, result.written);
  }
  function writeNumber(value) {
    if (Number.isNaN(value))
      return pushASCII("'nan");
    if (value === Infinity)
      return pushASCII("'inf");
    if (value === -Infinity)
      return pushASCII("'nif");
    const [base, exp] = splitNumber(value);
    if (exp >= 0 && exp < 5 && Number.isInteger(base) && Number.isSafeInteger(base)) {
      return emitSigned(TAG_PLUS, value);
    }
    emitSigned(TAG_PLUS, base);
    return emitSigned(TAG_STAR, exp);
  }
  function writeArray(value) {
    const start = pos;
    writeValues(value);
    return emitUnsigned(TAG_SEMI, pos - start);
  }
  function writeB64Fixed(target, offset, num, width) {
    for (let i = width - 1;i >= 0; i--) {
      target[offset + i] = b64encodeTable[num % 64];
      num = num / 64 | 0;
    }
  }
  function writeIndex(offsets, count) {
    let minOffset = offsets[0];
    for (let i = 1;i < count; i++) {
      if (offsets[i] < minOffset)
        minOffset = offsets[i];
    }
    const width = Math.max(1, Math.ceil(Math.log(pos - minOffset + 1) / Math.log(64)));
    if (width > 8)
      throw new Error(`Index width exceeds maximum of 8 characters: ${width}`);
    const totalBytes = count * width;
    ensureCapacity(totalBytes + 16);
    for (let i = 0;i < count; i++) {
      writeB64Fixed(buf, off + i * width, pos - offsets[i], width);
    }
    pos += totalBytes;
    off += totalBytes;
    emitUnsigned(TAG_HASH, count << 3 | width - 1);
  }
  function writeValues(values) {
    const length = values.length;
    if (length > indexThreshold) {
      const offsets = new Array(length);
      for (let i = length - 1;i >= 0; i--) {
        writeAny(values[i]);
        offsets[i] = pos;
      }
      writeIndex(offsets, length);
    } else {
      for (let i = length - 1;i >= 0; i--) {
        writeAny(values[i]);
      }
    }
  }
  function writeObject(value, keys) {
    if (!keys)
      keys = Object.keys(value);
    const length = keys.length;
    if (length === 0)
      return pushASCII(":");
    let schemaLeaf = schemaTrie;
    for (let i = 0;i < length; i++) {
      const k = keys[i];
      schemaLeaf = schemaLeaf[k] ??= Object.create(null);
    }
    const schemaTarget = schemaLeaf[SCHEMA_OFFSET];
    if (schemaTarget !== undefined)
      return writeSchemaObject(value, schemaTarget, keys);
    const before = pos;
    const needsIndex = length > indexThreshold;
    if (needsIndex) {
      const sortedIndices = new Array(length);
      for (let i = 0;i < length; i++)
        sortedIndices[i] = i;
      sortedIndices.sort((a, b) => utf8Sort(keys[a], keys[b]));
      const keyOffsets = new Array(length);
      for (let i = length - 1;i >= 0; i--) {
        const key = keys[i];
        writeAny(value[key]);
        writeAny(key);
        keyOffsets[i] = pos;
      }
      const sortedOffsets = new Array(length);
      for (let i = 0;i < length; i++) {
        sortedOffsets[i] = keyOffsets[sortedIndices[i]];
      }
      writeIndex(sortedOffsets, length);
    } else {
      for (let i = length - 1;i >= 0; i--) {
        const key = keys[i];
        writeAny(value[key]);
        writeAny(key);
      }
    }
    const ret = emitUnsigned(TAG_COLON, pos - before);
    schemaLeaf[SCHEMA_OFFSET] = pos;
    return ret;
  }
  function writeSchemaObject(value, target, keys) {
    const before = pos;
    const length = keys.length;
    if (length > indexThreshold) {
      const offsets = new Array(length);
      for (let i = length - 1;i >= 0; i--) {
        writeAny(value[keys[i]]);
        offsets[i] = pos;
      }
      writeIndex(offsets, length);
    } else {
      for (let i = length - 1;i >= 0; i--) {
        writeAny(value[keys[i]]);
      }
    }
    if (typeof target === "string")
      pushASCII(`'${target}`);
    else
      emitUnsigned(TAG_CARET, pos - target);
    return emitUnsigned(TAG_COLON, pos - before);
  }
}
// rx-read.ts
var textEncoder2 = new TextEncoder;
var textDecoder2 = new TextDecoder;
function makeCursor(data) {
  return {
    data,
    left: 0,
    right: data.length,
    tag: "null",
    val: 0,
    ixWidth: 0,
    ixCount: 0,
    schema: 0
  };
}
var _empty = new Uint8Array(0);
var _k = makeCursor(_empty);
var _s = makeCursor(_empty);
var _cc = makeCursor(_empty);
var _cmp = makeCursor(_empty);
function peekTag(c) {
  const { data } = c;
  let offset = c.right;
  while (--offset >= 0 && isB64(data[offset]))
    ;
  if (offset < 0)
    throw new SyntaxError("peekTag: no tag found");
  c.left = offset;
  return data[offset];
}
function unpackIndex(c, data, left, right) {
  const packed = b64Read(data, left, right);
  c.ixWidth = (packed & 7) + 1;
  c.ixCount = packed >> 3;
}
function read(c) {
  const { data } = c;
  let { right } = c;
  c.ixWidth = 0;
  c.ixCount = 0;
  c.schema = 0;
  const tag = peekTag(c);
  let { left } = c;
  if (tag === 39) {
    const nameLen = right - left - 1;
    if (nameLen === 1) {
      const ch = data[left + 1];
      if (ch === 116) {
        c.tag = "true";
        c.val = 0;
        return c.tag;
      }
      if (ch === 102) {
        c.tag = "false";
        c.val = 0;
        return c.tag;
      }
      if (ch === 110) {
        c.tag = "null";
        c.val = 0;
        return c.tag;
      }
      if (ch === 117) {
        c.tag = "undef";
        c.val = 0;
        return c.tag;
      }
    } else if (nameLen === 3) {
      const a = data[left + 1], b = data[left + 2], d = data[left + 3];
      if (a === 105 && b === 110 && d === 102) {
        c.tag = "float";
        c.val = Infinity;
        return c.tag;
      }
      if (a === 110 && b === 105 && d === 102) {
        c.tag = "float";
        c.val = -Infinity;
        return c.tag;
      }
      if (a === 110 && b === 97 && d === 110) {
        c.tag = "float";
        c.val = NaN;
        return c.tag;
      }
    }
    c.val = nameLen;
    return c.tag = "ref";
  }
  const b64 = b64Read(data, left + 1, right);
  switch (tag) {
    case 44:
      c.left = left - b64;
      c.val = b64;
      return c.tag = "str";
    case 43:
      c.val = fromZigZag(b64);
      return c.tag = "int";
    case 42: {
      const exp = fromZigZag(b64);
      const savedRight = c.right;
      c.right = left;
      read(c);
      c.val = parseFloat(`${c.val}e${exp}`);
      c.right = savedRight;
      return c.tag = "float";
    }
    case 58: {
      let content = left;
      c.left = left - b64;
      if (content > c.left) {
        _k.data = data;
        _k.right = content;
        let innerTag = peekTag(_k);
        if (innerTag === 39 || innerTag === 94) {
          let isSchema = true;
          if (innerTag === 94) {
            const target = _k.left - b64Read(data, _k.left + 1, content);
            _s.data = data;
            _s.right = target;
            const targetTag = peekTag(_s);
            isSchema = targetTag === 59 || targetTag === 58;
          }
          if (isSchema) {
            c.schema = content;
            content = _k.left;
          }
        }
        if (content > c.left) {
          _k.right = content;
          innerTag = peekTag(_k);
          if (innerTag === 35) {
            unpackIndex(c, data, _k.left + 1, content);
            content = _k.left - c.ixWidth * c.ixCount;
          }
        }
      }
      c.val = content;
      return c.tag = "object";
    }
    case 59: {
      let content = left;
      c.left = left - b64;
      if (content > c.left) {
        _k.data = data;
        _k.right = content;
        const ixTag = peekTag(_k);
        if (ixTag === 35) {
          unpackIndex(c, data, _k.left + 1, content);
          content = _k.left - c.ixWidth * c.ixCount;
        }
      }
      c.val = content;
      return c.tag = "array";
    }
    case 94:
      c.val = left - b64;
      return c.tag = "ptr";
    case 46:
      c.left = left - b64;
      c.val = left;
      return c.tag = "chain";
    default:
      throw new SyntaxError(`Unknown tag: ${String.fromCharCode(tag)}`);
  }
}
function strStart(c) {
  return c.left + (c.tag === "ref" ? 1 : 0);
}
function readStr(c) {
  const start = strStart(c);
  return textDecoder2.decode(c.data.subarray(start, start + c.val));
}
function resolveStr(c) {
  const { left: savedLeft, right: savedRight, tag: savedTag, val: savedVal } = c;
  const result = _resolveStr(c);
  c.left = savedLeft;
  c.right = savedRight;
  c.tag = savedTag;
  c.val = savedVal;
  return result;
}
function _resolveStr(c) {
  while (c.tag === "ptr") {
    c.right = c.val;
    read(c);
  }
  if (c.tag === "str")
    return readStr(c);
  if (c.tag === "chain") {
    const parts = [];
    let right = c.val;
    const left = c.left;
    while (right > left) {
      c.right = right;
      read(c);
      right = c.left;
      parts.push(_resolveStr(c));
    }
    return parts.join("");
  }
  throw new TypeError(`resolveStr: expected str, ptr, or chain, got ${c.tag}`);
}
function prepareKey(target) {
  return textEncoder2.encode(target);
}
function nodeCompare(c, key, offset) {
  while (c.tag === "ptr") {
    c.right = c.val;
    read(c);
  }
  if (c.tag === "str" || c.tag === "ref") {
    const start = strStart(c);
    const byteLen = c.val;
    const { data } = c;
    const len = Math.min(byteLen, key.length - offset);
    for (let i = 0;i < len; i++) {
      const diff = data[start + i] - key[offset + i];
      if (diff !== 0)
        return { cmp: diff, offset: offset + i };
    }
    if (byteLen > key.length - offset)
      return { cmp: 1, offset: key.length };
    return { cmp: 0, offset: offset + byteLen };
  }
  if (c.tag === "chain") {
    let right = c.val;
    const left = c.left;
    while (right > left) {
      c.right = right;
      read(c);
      right = c.left;
      const result = nodeCompare(c, key, offset);
      if (result.cmp !== 0)
        return result;
      offset = result.offset;
    }
    return { cmp: 0, offset };
  }
  return { cmp: NaN, offset };
}
function strCompare(c, target) {
  _cmp.data = c.data;
  _cmp.left = c.left;
  _cmp.right = c.right;
  _cmp.tag = c.tag;
  _cmp.val = c.val;
  const { cmp, offset } = nodeCompare(_cmp, target, 0);
  if (cmp !== 0)
    return cmp;
  return offset < target.length ? -1 : 0;
}
function strEquals(c, target) {
  return strCompare(c, target) === 0;
}
function strHasPrefix(c, prefix) {
  if (prefix.length === 0)
    return true;
  _cmp.data = c.data;
  _cmp.left = c.left;
  _cmp.right = c.right;
  _cmp.tag = c.tag;
  _cmp.val = c.val;
  const { offset } = nodeCompare(_cmp, prefix, 0);
  return offset === prefix.length;
}
function seekChild(c, container, index) {
  if (container.ixWidth === 0) {
    throw new Error("seekChild requires an indexed container");
  }
  if (index < 0 || index >= container.ixCount) {
    throw new RangeError(`seekChild: index ${index} out of range [0, ${container.ixCount})`);
  }
  const { data } = container;
  const { val: ixBase, ixWidth } = container;
  const entryLeft = ixBase + index * ixWidth;
  const delta = b64Read(data, entryLeft, entryLeft + ixWidth);
  c.data = data;
  c.right = ixBase - delta;
  read(c);
}
function collectChildren(container, offsets) {
  _cc.data = container.data;
  let right = container.val;
  const end = container.left;
  let count = 0;
  while (right > end) {
    if (count >= offsets.length)
      offsets.push(right);
    else
      offsets[count] = right;
    count++;
    _cc.right = right;
    read(_cc);
    right = _cc.left;
  }
  return count;
}
function keyEquals(target) {
  return strEquals(_k, target);
}
function findKey(c, container, target) {
  if (container.tag !== "object")
    return false;
  if (typeof target === "string")
    target = prepareKey(target);
  const { data } = container;
  _k.data = data;
  if (container.ixWidth > 0 && container.ixCount > 0 && container.schema === 0) {
    let lo = 0, hi = container.ixCount;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      seekChild(c, container, mid);
      const cmp = strCompare(c, target);
      if (cmp < 0)
        lo = mid + 1;
      else
        hi = mid;
    }
    if (lo < container.ixCount) {
      seekChild(c, container, lo);
      if (strEquals(c, target)) {
        c.data = data;
        c.right = c.left;
        read(c);
        return true;
      }
    }
    return false;
  }
  let right = container.val;
  const end = container.left;
  if (container.schema !== 0) {
    _s.data = data;
    _s.right = container.schema;
    read(_s);
    if (_s.tag === "ptr") {
      _s.right = _s.val;
      read(_s);
    }
    let keyRight = _s.val;
    const keyEnd = _s.left;
    let valRight = container.val;
    if (_s.tag === "object") {
      while (keyRight > keyEnd && valRight > end) {
        _k.right = keyRight;
        read(_k);
        const matched = keyEquals(target);
        _s.data = data;
        _s.right = _k.left;
        read(_s);
        keyRight = _s.left;
        if (matched) {
          c.data = data;
          c.right = valRight;
          read(c);
          return true;
        }
        c.data = data;
        c.right = valRight;
        read(c);
        valRight = c.left;
      }
    }
    if (_s.tag === "array") {
      while (keyRight > keyEnd && valRight > end) {
        _k.right = keyRight;
        read(_k);
        keyRight = _k.left;
        if (keyEquals(target)) {
          c.data = data;
          c.right = valRight;
          read(c);
          return true;
        }
        c.data = data;
        c.right = valRight;
        read(c);
        valRight = c.left;
      }
    }
    return false;
  }
  while (right > end) {
    _k.right = right;
    read(_k);
    if (keyEquals(target)) {
      c.data = data;
      c.right = _k.left;
      read(c);
      return true;
    }
    c.data = data;
    c.right = _k.left;
    read(c);
    right = c.left;
  }
  return false;
}
function findByPrefix(c, container, prefix, visitor) {
  if (container.tag !== "object")
    return;
  if (typeof prefix === "string")
    prefix = prepareKey(prefix);
  const { data } = container;
  if (container.schema !== 0)
    return;
  if (container.ixWidth > 0 && container.ixCount > 0) {
    let lo = 0, hi = container.ixCount;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      seekChild(c, container, mid);
      const cmp = strCompare(c, prefix);
      if (cmp < 0)
        lo = mid + 1;
      else
        hi = mid;
    }
    for (let i = lo;i < container.ixCount; i++) {
      seekChild(c, container, i);
      const keyRight = c.right;
      const keyLeft = c.left;
      if (!strHasPrefix(c, prefix))
        break;
      _cc.data = data;
      _cc.right = keyRight;
      read(_cc);
      c.data = data;
      c.right = keyLeft;
      read(c);
      if (visitor(_cc, c) === false)
        return;
    }
    return;
  }
  _k.data = data;
  let right = container.val;
  const end = container.left;
  while (right > end) {
    _k.right = right;
    read(_k);
    const keyLeft = _k.left;
    const keyRight = right;
    if (strHasPrefix(_k, prefix)) {
      _cc.data = data;
      _cc.right = keyRight;
      read(_cc);
      c.data = data;
      c.right = keyLeft;
      read(c);
      if (visitor(_cc, c) === false)
        return;
    } else {
      c.data = data;
      c.right = keyLeft;
      read(c);
    }
    right = c.left;
  }
}
function rawBytes(c) {
  return c.data.subarray(c.left, c.right);
}
var HANDLE = Symbol("rexc.handle");
function _openContext(buffer, refs) {
  const nodeMap = new WeakMap;
  const proxyCache = new Map;
  const scratch = makeCursor(buffer);
  function snap(c) {
    return {
      data: c.data,
      right: c.right,
      tag: c.tag,
      val: c.val,
      left: c.left,
      ixWidth: c.ixWidth,
      ixCount: c.ixCount,
      schema: c.schema
    };
  }
  function resolveRef(c) {
    if (!refs)
      return;
    const name = readStr(c);
    return name in refs ? refs[name] : undefined;
  }
  function resolveKeyStr(c) {
    const { left: savedLeft, right: savedRight, tag: savedTag, val: savedVal } = c;
    while (c.tag === "ptr") {
      c.right = c.val;
      read(c);
    }
    let result;
    if (c.tag === "ref" && refs) {
      const val = resolveRef(c);
      result = typeof val === "string" ? val : resolveStr(c);
    } else {
      result = resolveStr(c);
    }
    c.left = savedLeft;
    c.right = savedRight;
    c.tag = savedTag;
    c.val = savedVal;
    return result;
  }
  function wrap(c) {
    while (c.tag === "ptr") {
      c.right = c.val;
      read(c);
    }
    if (c.tag === "ref")
      return resolveRef(c);
    const cached = proxyCache.get(c.right);
    if (cached !== undefined)
      return cached;
    switch (c.tag) {
      case "int":
      case "float":
        return c.val;
      case "str":
        return readStr(c);
      case "chain":
        return resolveStr(c);
      case "true":
        return true;
      case "false":
        return false;
      case "null":
        return null;
      case "undef":
        return;
    }
    const info = snap(c);
    const target = c.tag === "array" ? [] : Object.create(null);
    nodeMap.set(target, info);
    const proxy = new Proxy(target, handler);
    proxyCache.set(c.right, proxy);
    return proxy;
  }
  function childCount(info) {
    if (info._count !== undefined)
      return info._count;
    if (info.ixCount > 0)
      return info._count = info.ixCount;
    if (info.tag === "array") {
      ensureOffsets(info);
      return info._count;
    }
    let right = info.val, n = 0;
    while (right > info.left) {
      scratch.data = info.data;
      scratch.right = right;
      read(scratch);
      right = scratch.left;
      n++;
    }
    return info._count = info.schema !== 0 ? n : n / 2;
  }
  function ensureOffsets(info) {
    if (!info._offsets) {
      info._offsets = [];
      info._count = collectChildren(info, info._offsets);
    }
    return info._offsets;
  }
  function getChild(info, index) {
    if (index < 0 || index >= childCount(info))
      return;
    if (info.ixWidth > 0) {
      seekChild(scratch, info, index);
      return wrap(scratch);
    }
    const offsets = ensureOffsets(info);
    scratch.data = info.data;
    scratch.right = offsets[index];
    read(scratch);
    return wrap(scratch);
  }
  function getValue(info, key) {
    if (!info._keyMap && info.schema !== 0)
      ensureKeyMap(info);
    if (info._keyMap) {
      const valRight = info._keyMap.get(key);
      if (valRight === undefined)
        return;
      scratch.data = info.data;
      scratch.right = valRight;
      read(scratch);
      return wrap(scratch);
    }
    scratch.data = info.data;
    if (findKey(scratch, info, key))
      return wrap(scratch);
    return;
  }
  function ensureKeyMap(info) {
    if (info._keyMap) {
      return { keys: info._keys, map: info._keyMap };
    }
    const keys = [];
    const map = new Map;
    const kc = makeCursor(info.data);
    if (info.schema !== 0) {
      const sc = makeCursor(info.data);
      sc.right = info.schema;
      read(sc);
      while (sc.tag === "ptr") {
        sc.right = sc.val;
        read(sc);
      }
      if (sc.tag === "ref" && refs) {
        const refVal = resolveRef(sc);
        let valRight = info.val;
        const keyStrings = Array.isArray(refVal) ? refVal : refVal && typeof refVal === "object" ? Object.keys(refVal) : [];
        for (const name of keyStrings) {
          keys.push(name);
          map.set(name, valRight);
          scratch.data = info.data;
          scratch.right = valRight;
          read(scratch);
          valRight = scratch.left;
        }
      } else {
        kc.data = sc.data;
        let valRight = info.val;
        if (sc.tag === "object") {
          let keyRight = sc.val;
          const keyEnd = sc.left;
          while (keyRight > keyEnd) {
            kc.right = keyRight;
            read(kc);
            const nextRight = kc.left;
            const name = resolveKeyStr(kc);
            keys.push(name);
            map.set(name, valRight);
            scratch.data = info.data;
            scratch.right = valRight;
            read(scratch);
            valRight = scratch.left;
            sc.right = nextRight;
            read(sc);
            keyRight = sc.left;
          }
        } else if (sc.tag === "array") {
          let keyRight = sc.val;
          const keyEnd = sc.left;
          while (keyRight > keyEnd) {
            kc.right = keyRight;
            read(kc);
            const name = resolveKeyStr(kc);
            keys.push(name);
            map.set(name, valRight);
            scratch.data = info.data;
            scratch.right = valRight;
            read(scratch);
            valRight = scratch.left;
            keyRight = kc.left;
          }
        }
      }
    } else {
      let right = info.val;
      while (right > info.left) {
        kc.data = info.data;
        kc.right = right;
        read(kc);
        const keyLeft = kc.left;
        const name = resolveKeyStr(kc);
        keys.push(name);
        map.set(name, keyLeft);
        kc.data = info.data;
        kc.right = keyLeft;
        read(kc);
        right = kc.left;
      }
    }
    info._keys = keys;
    info._keyMap = map;
    return { keys, map };
  }
  const handler = {
    get(target, prop) {
      const info = nodeMap.get(target);
      if (prop === HANDLE)
        return { data: info.data, right: info.right };
      if (prop === Symbol.iterator) {
        if (info.tag === "array") {
          return function* () {
            const n = childCount(info);
            for (let i = 0;i < n; i++)
              yield getChild(info, i);
          };
        }
        if (info.tag === "object") {
          return function* () {
            const ks = ensureKeyMap(info).keys;
            for (const k of ks)
              yield [k, getValue(info, k)];
          };
        }
        return;
      }
      if (typeof prop === "symbol")
        return;
      if (info.tag === "array") {
        if (prop === "length")
          return childCount(info);
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0)
          return getChild(info, idx);
        const method = Array.prototype[prop];
        if (typeof method === "function") {
          return function(...args) {
            const n = childCount(info);
            const arr = new Array(n);
            for (let i = 0;i < n; i++)
              arr[i] = getChild(info, i);
            return method.apply(arr, args);
          };
        }
        return;
      }
      if (info.tag === "object")
        return getValue(info, prop);
      return;
    },
    has(target, prop) {
      const info = nodeMap.get(target);
      if (prop === HANDLE)
        return true;
      if (typeof prop === "symbol")
        return false;
      if (info.tag === "array") {
        if (prop === "length")
          return true;
        const idx = Number(prop);
        return Number.isInteger(idx) && idx >= 0 && idx < childCount(info);
      }
      if (info.tag === "object") {
        if (!info._keyMap && info.schema !== 0)
          ensureKeyMap(info);
        if (info._keyMap)
          return info._keyMap.has(prop);
        scratch.data = info.data;
        return findKey(scratch, info, prop);
      }
      return false;
    },
    ownKeys(target) {
      const info = nodeMap.get(target);
      if (info.tag === "array") {
        const n = childCount(info);
        const ks = [];
        for (let i = 0;i < n; i++)
          ks.push(String(i));
        ks.push("length");
        return ks;
      }
      return ensureKeyMap(info).keys;
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === "symbol")
        return;
      const info = nodeMap.get(target);
      if (info.tag === "array") {
        if (prop === "length") {
          return { configurable: false, enumerable: false, value: childCount(info), writable: true };
        }
        const idx = Number(prop);
        if (typeof prop === "string" && Number.isInteger(idx) && idx >= 0 && idx < childCount(info)) {
          return { configurable: true, enumerable: true, value: getChild(info, idx) };
        }
        return;
      }
      if (info.tag === "object" && typeof prop === "string") {
        if (!info._keyMap && info.schema !== 0)
          ensureKeyMap(info);
        if (info._keyMap) {
          if (info._keyMap.has(prop)) {
            return { configurable: true, enumerable: true, value: getValue(info, prop) };
          }
        } else {
          scratch.data = info.data;
          if (findKey(scratch, info, prop)) {
            return { configurable: true, enumerable: true, value: wrap(scratch) };
          }
        }
      }
      return;
    },
    set() {
      throw new TypeError("rexc data is read-only");
    },
    deleteProperty() {
      throw new TypeError("rexc data is read-only");
    }
  };
  function resolve(right) {
    scratch.data = buffer;
    scratch.right = right;
    read(scratch);
    return wrap(scratch);
  }
  const root = resolve(buffer.length);
  return { root, resolve };
}
function open(buffer, refs) {
  return _openContext(buffer, refs).root;
}
function handle(proxy) {
  if (proxy && typeof proxy === "object" && HANDLE in proxy) {
    return proxy[HANDLE];
  }
  return;
}
var TAG_CHARS = {
  43: "+",
  42: "*",
  44: ",",
  39: "'",
  58: ":",
  59: ";",
  94: "^",
  46: ".",
  35: "#"
};
function inspect(buffer, refs) {
  const ctx = _openContext(buffer, refs);
  const stateMap = new WeakMap;
  function resolveNode(node) {
    let current = node;
    let depth = 0;
    while (current.tag === "^" && depth++ < 100) {
      const target = current.left - current.b64;
      current = makeNode(target);
    }
    return current;
  }
  function parseTag(right) {
    const c = makeCursor(buffer);
    c.right = right;
    const tagByte = peekTag(c);
    const left = c.left;
    const tagChar = TAG_CHARS[tagByte] ?? String.fromCharCode(tagByte);
    let b64val;
    let size;
    switch (tagByte) {
      case 43:
        b64val = fromZigZag(b64Read(buffer, left + 1, right));
        size = 0;
        break;
      case 42: {
        b64val = fromZigZag(b64Read(buffer, left + 1, right));
        const inner = makeCursor(buffer);
        inner.right = left;
        read(inner);
        size = left - inner.left;
        break;
      }
      case 44:
        b64val = b64Read(buffer, left + 1, right);
        size = b64val;
        break;
      case 39:
        b64val = textDecoder2.decode(buffer.subarray(left + 1, right));
        size = 0;
        break;
      case 58:
        b64val = b64Read(buffer, left + 1, right);
        size = b64val;
        break;
      case 59:
        b64val = b64Read(buffer, left + 1, right);
        size = b64val;
        break;
      case 94:
        b64val = b64Read(buffer, left + 1, right);
        size = 0;
        break;
      case 46:
        b64val = b64Read(buffer, left + 1, right);
        size = b64val;
        break;
      case 35: {
        const packed = b64Read(buffer, left + 1, right);
        const width = (packed & 7) + 1;
        const count = packed >> 3;
        b64val = { count, width };
        size = width * count;
        break;
      }
      default:
        throw new SyntaxError(`inspect: unknown tag 0x${tagByte.toString(16)}`);
    }
    return { left, tagByte, tagChar, b64val, size };
  }
  function ensureChild(state, idx) {
    if (idx < state.cache.length)
      return state.cache[idx];
    if (state.done)
      return;
    while (state.cache.length <= idx) {
      if (state.nextPos <= state.end) {
        state.done = true;
        return;
      }
      const child = makeNode(state.nextPos);
      state.cache.push(child);
      const cs = stateMap.get(child);
      state.nextPos = cs.left - cs.size;
    }
    return state.cache[idx];
  }
  function ensureAll(state) {
    if (state.done)
      return;
    while (state.nextPos > state.end) {
      const child = makeNode(state.nextPos);
      state.cache.push(child);
      const cs = stateMap.get(child);
      state.nextPos = cs.left - cs.size;
    }
    state.done = true;
  }
  function makeNode(right) {
    const { left, tagChar, b64val, size } = parseTag(right);
    const state = {
      data: buffer,
      left,
      right,
      size,
      tag: tagChar,
      b64: b64val,
      cache: [],
      nextPos: left,
      end: left - size,
      done: !(tagChar === ":" || tagChar === ";" || tagChar === "." || tagChar === "*")
    };
    let _value;
    let _hasValue = false;
    const target = Object.create(null);
    const proxy = new Proxy(target, {
      get(_, prop) {
        if (typeof prop === "string") {
          const idx = Number(prop);
          if (Number.isInteger(idx) && idx >= 0) {
            return ensureChild(state, idx);
          }
        }
        switch (prop) {
          case "data":
            return buffer;
          case "left":
            return state.left;
          case "right":
            return state.right;
          case "size":
            return state.size;
          case "tag":
            return state.tag;
          case "b64":
            return state.b64;
          case "value":
            if (!_hasValue) {
              _value = ctx.resolve(right);
              _hasValue = true;
            }
            return _value;
          case "length":
            ensureAll(state);
            return state.cache.length;
          case "entryCount": {
            if (state.tag === ":" || state.tag === ";") {
              for (let ci = 0;ci < 2; ci++) {
                const child = ensureChild(state, ci);
                if (!child)
                  break;
                const cs = stateMap.get(child);
                if (cs.tag === "#")
                  return cs.b64.count;
              }
              if (state.tag === ":") {
                let n = 0;
                for (const _ of entriesOf(proxy))
                  n++;
                return n;
              }
              ensureAll(state);
              return state.cache.length;
            }
            return 0;
          }
          case "keys":
            return () => keysOf(proxy);
          case "values":
            return () => valuesOf(proxy);
          case "entries":
            return () => entriesOf(proxy);
          case "filteredKeys":
            return (prefix) => filteredKeysOf(proxy, prefix);
          case "index":
            return (key) => indexOf(proxy, key);
          case "resolve":
            return resolveNode(proxy);
          case Symbol.iterator:
            return function* () {
              let i = 0;
              while (true) {
                const child = ensureChild(state, i);
                if (child === undefined)
                  return;
                yield child;
                i++;
              }
            };
          case "toJSON":
            return () => {
              const obj = { tag: state.tag, b64: state.b64, left: state.left, right: state.right, size: state.size };
              if (state.size > 0 && (state.tag === ":" || state.tag === ";" || state.tag === "." || state.tag === "*")) {
                const children = [];
                for (const child of proxy)
                  children.push(child);
                obj.children = children;
              }
              return obj;
            };
        }
        if (typeof prop === "string" && typeof Array.prototype[prop] === "function") {
          return function(...args) {
            ensureAll(state);
            return Array.prototype[prop].apply(state.cache, args);
          };
        }
        return;
      },
      has(_, prop) {
        if (typeof prop === "string") {
          const idx = Number(prop);
          if (Number.isInteger(idx) && idx >= 0) {
            return ensureChild(state, idx) !== undefined;
          }
        }
        if (prop === "length" || prop === "tag" || prop === "b64" || prop === "left" || prop === "right" || prop === "size" || prop === "value" || prop === "data" || prop === "keys" || prop === "values" || prop === "entries" || prop === "filteredKeys" || prop === "index" || prop === "resolve" || prop === Symbol.iterator) {
          return true;
        }
        return false;
      },
      ownKeys() {
        ensureAll(state);
        const ks = [];
        for (let i = 0;i < state.cache.length; i++)
          ks.push(String(i));
        ks.push("length", "tag", "b64", "left", "right", "size");
        return ks;
      },
      getOwnPropertyDescriptor(_, prop) {
        if (prop === "length") {
          ensureAll(state);
          return { configurable: true, enumerable: false, value: state.cache.length, writable: false };
        }
        if (typeof prop === "string") {
          const idx = Number(prop);
          if (Number.isInteger(idx) && idx >= 0) {
            const child = ensureChild(state, idx);
            if (child !== undefined) {
              return { configurable: true, enumerable: true, value: child, writable: false };
            }
          }
        }
        if (prop === "tag")
          return { configurable: true, enumerable: true, value: state.tag, writable: false };
        if (prop === "b64")
          return { configurable: true, enumerable: true, value: state.b64, writable: false };
        if (prop === "left")
          return { configurable: true, enumerable: true, value: state.left, writable: false };
        if (prop === "right")
          return { configurable: true, enumerable: true, value: state.right, writable: false };
        if (prop === "size")
          return { configurable: true, enumerable: true, value: state.size, writable: false };
        return;
      },
      set() {
        throw new TypeError("inspect nodes are read-only");
      },
      deleteProperty() {
        throw new TypeError("inspect nodes are read-only");
      }
    });
    stateMap.set(proxy, state);
    return proxy;
  }
  function* entriesOf(node) {
    if (node.tag !== ":")
      return;
    const c = makeCursor(buffer);
    c.data = buffer;
    c.right = node.right;
    read(c);
    const hasSchema = c.schema !== 0;
    if (hasSchema) {
      const sc = makeCursor(buffer);
      sc.right = c.schema;
      read(sc);
      while (sc.tag === "ptr") {
        sc.right = sc.val;
        read(sc);
      }
      const contentEnd = node.left - node.size;
      let valPos = c.val;
      if (sc.tag === "array") {
        let keyPos = sc.val;
        const keyEnd = sc.left;
        while (keyPos > keyEnd && valPos > contentEnd) {
          const keyNode = makeNode(keyPos);
          const valNode = makeNode(valPos);
          yield [keyNode, valNode];
          const ks = stateMap.get(keyNode);
          const vs = stateMap.get(valNode);
          keyPos = ks.left - ks.size;
          valPos = vs.left - vs.size;
        }
      } else if (sc.tag === "object") {
        const kc = makeCursor(buffer);
        let keyPos = sc.val;
        const keyEnd = sc.left;
        while (keyPos > keyEnd && valPos > contentEnd) {
          const keyNode = makeNode(keyPos);
          const valNode = makeNode(valPos);
          yield [keyNode, valNode];
          const ks = stateMap.get(keyNode);
          const vs = stateMap.get(valNode);
          kc.data = buffer;
          kc.right = ks.left - ks.size;
          read(kc);
          keyPos = kc.left;
          valPos = vs.left - vs.size;
        }
      }
      return;
    }
    const contentEnd = node.left - node.size;
    let pos = c.val;
    while (pos > contentEnd) {
      const keyNode = makeNode(pos);
      const ks = stateMap.get(keyNode);
      const keyLeft = ks.left - ks.size;
      if (keyLeft <= contentEnd)
        break;
      const valNode = makeNode(keyLeft);
      const vs = stateMap.get(valNode);
      yield [keyNode, valNode];
      pos = vs.left - vs.size;
    }
  }
  function* keysOf(node) {
    for (const [k] of entriesOf(node))
      yield k;
  }
  function* valuesOf(node) {
    if (node.tag === ";") {
      const c = makeCursor(buffer);
      c.data = buffer;
      c.right = node.right;
      read(c);
      const contentEnd = node.left - node.size;
      let pos = c.val;
      while (pos > contentEnd) {
        const child = makeNode(pos);
        yield child;
        const cs = stateMap.get(child);
        pos = cs.left - cs.size;
      }
      return;
    }
    if (node.tag === ":") {
      for (const [, v] of entriesOf(node))
        yield v;
    }
  }
  function* filteredKeysOf(node, prefix) {
    if (node.tag !== ":")
      return;
    const prefixBytes = prepareKey(prefix);
    const c = makeCursor(buffer);
    c.data = buffer;
    c.right = node.right;
    read(c);
    if (c.ixWidth > 0 && c.ixCount > 0 && c.schema === 0) {
      const container = { ...c, data: buffer };
      const sc2 = makeCursor(buffer);
      let lo = 0, hi = c.ixCount;
      while (lo < hi) {
        const mid = lo + hi >>> 1;
        seekChild(sc2, container, mid);
        const cmp = strCompare(sc2, prefixBytes);
        if (cmp < 0)
          lo = mid + 1;
        else
          hi = mid;
      }
      for (let i = lo;i < container.ixCount; i++) {
        seekChild(sc2, container, i);
        if (!strHasPrefix(sc2, prefixBytes))
          break;
        const keyNode = makeNode(sc2.right);
        const valNode = makeNode(sc2.left);
        yield [keyNode, valNode];
      }
      return;
    }
    for (const [k, v] of entriesOf(node)) {
      const kc = makeCursor(buffer);
      kc.data = buffer;
      kc.right = k.right;
      read(kc);
      if (strHasPrefix(kc, prefixBytes)) {
        yield [k, v];
      }
    }
  }
  function indexOf(node, key) {
    const c = makeCursor(buffer);
    c.data = buffer;
    c.right = node.right;
    read(c);
    if (node.tag === ";" && typeof key === "number") {
      if (c.ixWidth > 0 && c.ixCount > 0) {
        if (key < 0 || key >= c.ixCount)
          return;
        const container = { ...c, data: buffer };
        seekChild(c, container, key);
        return makeNode(c.right);
      }
      const contentEnd = node.left - node.size;
      let pos = c.val;
      let i = 0;
      while (pos > contentEnd) {
        const child = makeNode(pos);
        if (i === key)
          return child;
        const cs = stateMap.get(child);
        pos = cs.left - cs.size;
        i++;
      }
      return;
    }
    if (node.tag === ":" && typeof key === "string") {
      const container = { ...c, data: buffer };
      const result = makeCursor(buffer);
      if (findKey(result, container, key)) {
        return makeNode(result.right);
      }
      return;
    }
    return;
  }
  return makeNode(buffer.length);
}
function decode(input, options) {
  return open(input, options?.refs);
}
function parse(input, options) {
  return decode(textEncoder2.encode(input), options);
}
// rxb.ts
var TAG_INT = 0;
var TAG_DECIMAL = 1;
var TAG_STRING = 2;
var TAG_HEXSTR = 3;
var TAG_REF = 4;
var TAG_LIST = 5;
var TAG_MAP = 6;
var TAG_POINTER = 7;
var TAG_CHAIN = 8;
var TAG_INDEX = 9;
var TAG_B64STR = 10;
var REF_NULL = 0;
var REF_TRUE = 1;
var REF_FALSE = 2;
var REF_UNDEF = 3;
var REF_INF = 4;
var REF_NINF = 5;
var REF_NAN = 6;
var REF_EXTERNAL_BASE = 7;
function tagVarintSize(tag, value) {
  if (value < 8)
    return 1;
  let n = 1;
  value = Math.floor(value / 8);
  while (value > 0) {
    n++;
    value = Math.floor(value / 128);
  }
  return n;
}
function tagVarintWrite(data, offset, tag, value) {
  const tagBits = value & 7;
  const tagByte = tagBits << 4 | tag & 15;
  let remaining = Math.floor(value / 8);
  if (remaining === 0) {
    data[offset] = tagByte;
    return 1;
  }
  const extBytes = [];
  while (remaining > 0) {
    extBytes.push(remaining & 127 | 128);
    remaining = Math.floor(remaining / 128);
  }
  let pos = offset;
  data[pos++] = tagByte;
  for (let i = extBytes.length - 1;i >= 0; i--) {
    data[pos++] = extBytes[i];
  }
  return pos - offset;
}
function tagVarintRead(data, right) {
  let pos = right - 1;
  let extValue = 0;
  let shift = 1;
  while (pos >= 0 && (data[pos] & 128) !== 0) {
    extValue = extValue + (data[pos] & 127) * shift;
    shift *= 128;
    pos--;
  }
  if (pos < 0)
    throw new SyntaxError("tagVarintRead: no tag byte found");
  const tagByte = data[pos];
  const tag = tagByte & 15;
  const tagBits = tagByte >> 4 & 7;
  const value = tagBits + extValue * 8;
  return { tag, value, left: pos };
}
var hexChars = new Uint8Array(256);
for (let i = 0;i < 256; i++)
  hexChars[i] = 255;
for (let i = 0;i < 10; i++)
  hexChars[48 + i] = i;
for (let i = 0;i < 6; i++)
  hexChars[97 + i] = 10 + i;
var hexDigits = "0123456789abcdef";
var b64sChars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
var b64sDecodeTable = new Uint8Array(128).fill(255);
for (let i = 0;i < 64; i++)
  b64sDecodeTable[b64sChars.charCodeAt(i)] = i;
function classifyString(s) {
  if (s.length < 4)
    return 0;
  let allHex = true;
  for (let i = 0;i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 127 || b64sDecodeTable[c] === 255)
      return 0;
    if (allHex && hexChars[c] === 255)
      allHex = false;
  }
  return allHex ? 1 : 2;
}
function hexEncodeInto(hex, target, targetOff) {
  const byteLen = Math.ceil(hex.length / 2);
  const pad = hex.length % 2;
  for (let i = 0;i < hex.length; i++) {
    const nibble = hexChars[hex.charCodeAt(i)];
    const byteIdx = i + pad >> 1;
    if ((i + pad) % 2 === 0)
      target[targetOff + byteIdx] = nibble << 4;
    else
      target[targetOff + byteIdx] |= nibble;
  }
  return byteLen;
}
function hexDecode(data, start, byteLen, charCount) {
  let result = "";
  for (let i = 0;i < byteLen; i++) {
    const b = data[start + i];
    result += hexDigits[b >> 4];
    result += hexDigits[b & 15];
  }
  return charCount % 2 === 0 ? result : result.slice(1);
}
function b64sEncodeInto(s, target, targetOff) {
  const byteLen = Math.ceil(s.length * 6 / 8);
  let bitBuf = 0;
  let bitCount = 0;
  let byteIdx = targetOff;
  for (let i = 0;i < s.length; i++) {
    bitBuf = bitBuf << 6 | b64sDecodeTable[s.charCodeAt(i)];
    bitCount += 6;
    while (bitCount >= 8) {
      bitCount -= 8;
      target[byteIdx++] = bitBuf >> bitCount & 255;
    }
  }
  if (bitCount > 0) {
    target[byteIdx] = bitBuf << 8 - bitCount & 255;
  }
  return byteLen;
}
function b64sDecode(data, start, byteLen, charCount) {
  let result = "";
  let bitBuf = 0;
  let bitCount = 0;
  let byteIdx = start;
  for (let i = 0;i < charCount; i++) {
    while (bitCount < 6 && byteIdx < start + byteLen) {
      bitBuf = bitBuf << 8 | data[byteIdx++];
      bitCount += 8;
    }
    bitCount -= 6;
    result += b64sChars[bitBuf >> bitCount & 63];
  }
  return result;
}
var textEncoder3 = new TextEncoder;
var ENCODE_DEFAULTS2 = {
  refs: {}
};
function encode2(rootValue, options) {
  const opts = { ...ENCODE_DEFAULTS2, ...options };
  const indexThreshold = opts.indexThreshold ?? INDEX_THRESHOLD;
  const chainThreshold = opts.stringChainThreshold ?? Math.min(STRING_CHAIN_THRESHOLD, 24);
  const chainDelimiter = opts.stringChainDelimiter ?? "/.";
  const chainDelimSet = new Uint8Array(128);
  for (let i = 0;i < chainDelimiter.length; i++)
    chainDelimSet[chainDelimiter.charCodeAt(i)] = 1;
  function hasDelimiter(s, from) {
    for (let i = from;i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128 && chainDelimSet[c])
        return true;
    }
    return false;
  }
  function lastDelimiterPos(s, before) {
    for (let i = before;i >= 0; i--) {
      const c = s.charCodeAt(i);
      if (c < 128 && chainDelimSet[c])
        return i;
    }
    return -1;
  }
  function nextDelimiterPos(s, after) {
    for (let i = after;i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128 && chainDelimSet[c])
        return i;
    }
    return -1;
  }
  const refEntries = Object.entries({ ...opts.refs });
  const sortedRefNames = refEntries.map(([k]) => k).sort();
  const refNameToIndex = new Map;
  for (let i = 0;i < sortedRefNames.length; i++) {
    refNameToIndex.set(sortedRefNames[i], i);
  }
  const refsByKey = new Map;
  for (const [key, val] of refEntries) {
    const idx = refNameToIndex.get(key);
    refsByKey.set(makeKey(val), idx);
  }
  const seenOffsets = new Map;
  const SCHEMA_OFFSET = Symbol();
  const schemaTrie = Object.create(null);
  function schemaUpsert(keys) {
    let node = schemaTrie;
    for (let i = 0;i < keys.length; i++) {
      node = node[keys[i]] ??= Object.create(null);
    }
    return node;
  }
  const seenCosts = new Map;
  const CHUNK_SIZE = opts.chunkSize ?? 65536;
  const onChunk = opts.onChunk;
  const parts = [];
  let buf = new Uint8Array(CHUNK_SIZE);
  let pos = 0;
  let off = 0;
  function flush() {
    if (off === 0)
      return;
    const chunk = buf.subarray(0, off);
    if (onChunk)
      onChunk(chunk, pos - off);
    else
      parts.push(chunk);
    buf = new Uint8Array(CHUNK_SIZE);
    off = 0;
  }
  function ensureCapacity(needed) {
    if (off + needed <= buf.length)
      return;
    flush();
    if (needed > CHUNK_SIZE)
      buf = new Uint8Array(needed);
  }
  function emitTagVarint(tag, value) {
    const size = tagVarintSize(tag, value);
    ensureCapacity(size);
    tagVarintWrite(buf, off, tag, value);
    pos += size;
    off += size;
    return pos;
  }
  function emitSigned(tag, value) {
    return emitTagVarint(tag, toZigZag(value));
  }
  for (const [key, val] of refEntries) {
    if (typeof val === "object" && val !== null) {
      const schemaKeys = Array.isArray(val) ? val : Object.keys(val);
      schemaUpsert(schemaKeys)[SCHEMA_OFFSET] = key;
    }
  }
  const knownPrefixes = chainDelimiter ? new Set : undefined;
  const prefixLengths = chainDelimiter ? new Set : undefined;
  const hasRefs = refsByKey.size > 0;
  const complexityLimit = opts.dedupComplexityLimit ?? DEDUP_COMPLEXITY_LIMIT;
  const simpleValues = new WeakSet;
  (function prescan(val) {
    if (typeof val !== "object" || val === null)
      return 1;
    if (simpleValues.has(val))
      return 1;
    let c = 1;
    if (Array.isArray(val)) {
      for (let i = 0;i < val.length; i++)
        c += prescan(val[i]);
    } else {
      for (const k in val)
        c += 1 + prescan(val[k]);
    }
    if (c < complexityLimit)
      simpleValues.add(val);
    return c;
  })(rootValue);
  writeAny(rootValue);
  flush();
  if (onChunk)
    return;
  const output = new Uint8Array(pos);
  let outOff = 0;
  for (const part of parts) {
    output.set(part, outOff);
    outOff += part.byteLength;
  }
  return output;
  function isCheap(value) {
    if (value === null || value === undefined || typeof value === "boolean")
      return true;
    if (typeof value === "number") {
      if (Number.isInteger(value) && value >= -2048 && value <= 2048)
        return true;
      return false;
    }
    if (typeof value === "string") {
      return value.length <= 1;
    }
    return false;
  }
  function tryDedup(key) {
    const seenOffset = seenOffsets.get(key);
    if (seenOffset === undefined)
      return false;
    const delta = pos - seenOffset;
    const seenCost = seenCosts.get(key) ?? 0;
    if (tagVarintSize(TAG_POINTER, delta) < seenCost) {
      emitTagVarint(TAG_POINTER, delta);
      return true;
    }
    return false;
  }
  function recordDedup(key, before) {
    seenOffsets.set(key, pos);
    seenCosts.set(key, pos - before);
  }
  function writeAny(value) {
    if (!hasRefs && isCheap(value))
      return writeAnyInner(value);
    if (hasRefs) {
      const refKey = refsByKey.get(typeof value === "string" ? '"' + value : typeof value === "number" ? String(value) : makeKey(value));
      if (refKey !== undefined)
        return emitTagVarint(TAG_REF, refKey + REF_EXTERNAL_BASE);
      if (typeof value !== "string" && typeof value !== "number" && (typeof value !== "object" || value === null))
        return writeAnyInner(value);
    }
    if (typeof value === "string") {
      if (tryDedup(value))
        return pos;
      const before = pos;
      writeString(value);
      recordDedup(value, before);
      return pos;
    }
    if (typeof value === "number") {
      if (tryDedup(value))
        return pos;
      const before = pos;
      writeNumber(value);
      recordDedup(value, before);
      return pos;
    }
    const isArr = Array.isArray(value);
    if (simpleValues.has(value)) {
      const key = JSON.stringify(value);
      if (tryDedup(key))
        return pos;
      const before = pos;
      isArr ? writeArray(value) : writeObject(value);
      recordDedup(key, before);
      return pos;
    }
    return isArr ? writeArray(value) : writeObject(value);
  }
  function writeAnyInner(value) {
    switch (typeof value) {
      case "string":
        return writeString(value);
      case "number":
        return writeNumber(value);
      case "boolean":
        return emitTagVarint(TAG_REF, value ? REF_TRUE : REF_FALSE);
      case "undefined":
        return emitTagVarint(TAG_REF, REF_UNDEF);
      case "object":
        if (value === null)
          return emitTagVarint(TAG_REF, REF_NULL);
        if (Array.isArray(value))
          return writeArray(value);
        return writeObject(value);
      default:
        throw new TypeError(`Unsupported value type: ${typeof value}`);
    }
  }
  function writeString(value) {
    if (knownPrefixes && value.length > chainThreshold && hasDelimiter(value, 1)) {
      let offset = value.length;
      while (offset > 0) {
        offset = lastDelimiterPos(value, offset - 1);
        if (offset <= 0)
          break;
        if (prefixLengths.has(offset)) {
          const prefix = value.slice(0, offset);
          if (knownPrefixes.has(prefix)) {
            const before = pos;
            writeAny(value.substring(offset));
            writeAny(prefix);
            return emitTagVarint(TAG_CHAIN, pos - before);
          }
        }
      }
      offset = 0;
      while (offset < value.length) {
        const next = nextDelimiterPos(value, offset + 1);
        if (next === -1)
          break;
        const prefix = value.slice(0, next);
        knownPrefixes.add(prefix);
        prefixLengths.add(next);
        offset = next;
      }
    }
    const cls = classifyString(value);
    if (cls === 1) {
      const byteLen = Math.ceil(value.length / 2);
      ensureCapacity(byteLen + 16);
      hexEncodeInto(value, buf, off);
      pos += byteLen;
      off += byteLen;
      return emitTagVarint(TAG_HEXSTR, value.length);
    }
    if (cls === 2) {
      const byteLen = Math.ceil(value.length * 6 / 8);
      ensureCapacity(byteLen + 16);
      b64sEncodeInto(value, buf, off);
      pos += byteLen;
      off += byteLen;
      return emitTagVarint(TAG_B64STR, value.length);
    }
    const len = value.length;
    if (len < 128) {
      let ascii = true;
      for (let i = 0;i < len; i++) {
        if (value.charCodeAt(i) > 127) {
          ascii = false;
          break;
        }
      }
      if (ascii) {
        ensureCapacity(len + 16);
        for (let i = 0;i < len; i++) {
          buf[off + i] = value.charCodeAt(i);
        }
        pos += len;
        off += len;
        return emitTagVarint(TAG_STRING, len);
      }
    }
    const maxBytes = len * 3;
    ensureCapacity(maxBytes + 16);
    const result = textEncoder3.encodeInto(value, buf.subarray(off));
    pos += result.written;
    off += result.written;
    return emitTagVarint(TAG_STRING, result.written);
  }
  function writeNumber(value) {
    if (Number.isNaN(value))
      return emitTagVarint(TAG_REF, REF_NAN);
    if (value === Infinity)
      return emitTagVarint(TAG_REF, REF_INF);
    if (value === -Infinity)
      return emitTagVarint(TAG_REF, REF_NINF);
    const [base, exp] = splitNumber(value);
    if (exp >= 0 && exp < 5 && Number.isInteger(base) && Number.isSafeInteger(base)) {
      return emitSigned(TAG_INT, value);
    }
    emitSigned(TAG_INT, base);
    return emitSigned(TAG_DECIMAL, exp);
  }
  function writeArray(value) {
    const start = pos;
    writeValues(value);
    return emitTagVarint(TAG_LIST, pos - start);
  }
  function writeBinaryFixed(target, offset, num, width) {
    for (let i = width - 1;i >= 0; i--) {
      target[offset + i] = num & 255;
      num = num / 256 | 0;
    }
  }
  function binaryWidth(maxValue) {
    if (maxValue <= 255)
      return 1;
    if (maxValue <= 65535)
      return 2;
    if (maxValue <= 16777215)
      return 3;
    if (maxValue <= 4294967295)
      return 4;
    let w = 5;
    let limit = 1099511627776;
    while (maxValue >= limit && w < 8) {
      w++;
      limit *= 256;
    }
    return Math.min(w, 8);
  }
  function writeIndex(offsets, count) {
    let maxDelta = 0;
    for (let i = 0;i < count; i++) {
      const delta = pos - offsets[i];
      if (delta > maxDelta)
        maxDelta = delta;
    }
    const width = binaryWidth(maxDelta);
    if (width > 8)
      throw new Error(`Index width exceeds maximum of 8 bytes: ${width}`);
    const totalBytes = count * width;
    ensureCapacity(totalBytes + 16);
    for (let i = 0;i < count; i++) {
      writeBinaryFixed(buf, off + i * width, pos - offsets[i], width);
    }
    pos += totalBytes;
    off += totalBytes;
    emitTagVarint(TAG_INDEX, count << 3 | width - 1);
  }
  function writeValues(values) {
    const length = values.length;
    const offsets = length > indexThreshold ? new Array(length) : undefined;
    for (let i = length - 1;i >= 0; i--) {
      writeAny(values[i]);
      if (offsets)
        offsets[i] = pos;
    }
    if (offsets) {
      writeIndex(offsets, length);
    }
  }
  function writeObject(value, keys) {
    if (!keys)
      keys = Object.keys(value);
    const length = keys.length;
    if (length === 0)
      return emitTagVarint(TAG_MAP, 0);
    const schemaLeaf = length > 1 ? schemaUpsert(keys) : undefined;
    if (schemaLeaf) {
      const schemaTarget = schemaLeaf[SCHEMA_OFFSET];
      if (schemaTarget !== undefined)
        return writeSchemaObject(value, schemaTarget);
    }
    const before = pos;
    const needsIndex = length > indexThreshold;
    if (needsIndex) {
      const sortedIndices = new Array(length);
      for (let i = 0;i < length; i++)
        sortedIndices[i] = i;
      sortedIndices.sort((a, b) => keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0);
      const keyOffsets = new Array(length);
      for (let i = length - 1;i >= 0; i--) {
        const key = keys[i];
        writeAny(value[key]);
        writeAny(key);
        keyOffsets[i] = pos;
      }
      const sortedOffsets = new Array(length);
      for (let i = 0;i < length; i++) {
        sortedOffsets[i] = keyOffsets[sortedIndices[i]];
      }
      writeIndex(sortedOffsets, length);
    } else {
      for (let i = length - 1;i >= 0; i--) {
        const key = keys[i];
        writeAny(value[key]);
        writeAny(key);
      }
    }
    const ret = emitTagVarint(TAG_MAP, pos - before);
    if (schemaLeaf)
      schemaLeaf[SCHEMA_OFFSET] = pos;
    return ret;
  }
  function writeSchemaObject(value, target) {
    const before = pos;
    writeValues(Object.values(value));
    if (typeof target === "string") {
      const idx = refNameToIndex.get(target);
      if (idx !== undefined)
        emitTagVarint(TAG_REF, idx + REF_EXTERNAL_BASE);
    } else {
      emitTagVarint(TAG_POINTER, pos - target);
    }
    return emitTagVarint(TAG_MAP, pos - before);
  }
}
// rxb-read.ts
var textEncoder4 = new TextEncoder;
var textDecoder3 = new TextDecoder;
function makeCursor2(data) {
  return {
    data,
    left: 0,
    right: data.length,
    tag: "null",
    val: 0,
    ixWidth: 0,
    ixCount: 0,
    schema: 0
  };
}
var _empty2 = new Uint8Array(0);
var _k2 = makeCursor2(_empty2);
var _s2 = makeCursor2(_empty2);
var _cc2 = makeCursor2(_empty2);
var _cmp2 = makeCursor2(_empty2);
function unpackIndex2(c, packed) {
  c.ixWidth = (packed & 7) + 1;
  c.ixCount = packed >> 3;
}
function read2(c) {
  const { data } = c;
  c.ixWidth = 0;
  c.ixCount = 0;
  c.schema = 0;
  const { tag, value, left } = tagVarintRead(data, c.right);
  c.left = left;
  switch (tag) {
    case TAG_INT:
      c.val = fromZigZag(value);
      return c.tag = "int";
    case TAG_DECIMAL: {
      const exp = fromZigZag(value);
      const savedRight = c.right;
      c.right = left;
      read2(c);
      c.val = parseFloat(`${c.val}e${exp}`);
      c.right = savedRight;
      return c.tag = "float";
    }
    case TAG_STRING:
      c.left = left - value;
      c.val = value;
      return c.tag = "str";
    case TAG_HEXSTR:
      c.left = left - Math.ceil(value / 2);
      c.val = value;
      return c.tag = "hexstr";
    case TAG_B64STR:
      c.left = left - Math.ceil(value * 6 / 8);
      c.val = value;
      return c.tag = "b64str";
    case TAG_REF: {
      if (value === REF_TRUE) {
        c.val = 0;
        return c.tag = "true";
      }
      if (value === REF_FALSE) {
        c.val = 0;
        return c.tag = "false";
      }
      if (value === REF_NULL) {
        c.val = 0;
        return c.tag = "null";
      }
      if (value === REF_UNDEF) {
        c.val = 0;
        return c.tag = "undef";
      }
      if (value === REF_INF) {
        c.val = Infinity;
        return c.tag = "float";
      }
      if (value === REF_NINF) {
        c.val = -Infinity;
        return c.tag = "float";
      }
      if (value === REF_NAN) {
        c.val = NaN;
        return c.tag = "float";
      }
      c.val = value - REF_EXTERNAL_BASE;
      return c.tag = "ref";
    }
    case TAG_MAP: {
      let content = left;
      c.left = left - value;
      if (content > c.left) {
        const { tag: innerTag, value: innerVal, left: innerLeft } = tagVarintRead(data, content);
        if (innerTag === TAG_REF || innerTag === TAG_POINTER) {
          let isSchema = true;
          if (innerTag === TAG_POINTER) {
            const target = innerLeft - innerVal;
            const { tag: targetTag } = tagVarintRead(data, target);
            isSchema = targetTag === TAG_LIST || targetTag === TAG_MAP;
          }
          if (isSchema) {
            c.schema = content;
            content = innerLeft;
          }
        }
        if (content > c.left) {
          const { tag: ixTag, value: ixVal, left: ixLeft } = tagVarintRead(data, content);
          if (ixTag === TAG_INDEX) {
            unpackIndex2(c, ixVal);
            content = ixLeft - c.ixWidth * c.ixCount;
          }
        }
      }
      c.val = content;
      return c.tag = "object";
    }
    case TAG_LIST: {
      let content = left;
      c.left = left - value;
      if (content > c.left) {
        const { tag: ixTag, value: ixVal, left: ixLeft } = tagVarintRead(data, content);
        if (ixTag === TAG_INDEX) {
          unpackIndex2(c, ixVal);
          content = ixLeft - c.ixWidth * c.ixCount;
        }
      }
      c.val = content;
      return c.tag = "array";
    }
    case TAG_POINTER:
      c.val = left - value;
      return c.tag = "ptr";
    case TAG_CHAIN:
      c.left = left - value;
      c.val = left;
      return c.tag = "chain";
    default:
      throw new SyntaxError(`Unknown tag: 0x${tag.toString(16)}`);
  }
}
function readStr2(c) {
  if (c.tag === "hexstr") {
    const byteLen = Math.ceil(c.val / 2);
    return hexDecode(c.data, c.left, byteLen, c.val);
  }
  if (c.tag === "b64str") {
    const byteLen = Math.ceil(c.val * 6 / 8);
    return b64sDecode(c.data, c.left, byteLen, c.val);
  }
  return textDecoder3.decode(c.data.subarray(c.left, c.left + c.val));
}
function resolveStr2(c) {
  const { left: savedLeft, right: savedRight, tag: savedTag, val: savedVal } = c;
  const result = _resolveStr2(c);
  c.left = savedLeft;
  c.right = savedRight;
  c.tag = savedTag;
  c.val = savedVal;
  return result;
}
function _resolveStr2(c) {
  while (c.tag === "ptr") {
    c.right = c.val;
    read2(c);
  }
  if (c.tag === "str" || c.tag === "hexstr" || c.tag === "b64str")
    return readStr2(c);
  if (c.tag === "chain") {
    const parts = [];
    let right = c.val;
    const left = c.left;
    while (right > left) {
      c.right = right;
      read2(c);
      right = c.left;
      parts.push(_resolveStr2(c));
    }
    return parts.join("");
  }
  throw new TypeError(`resolveStr: expected str, hexstr, ptr, or chain, got ${c.tag}`);
}
function prepareKey2(target) {
  return textEncoder4.encode(target);
}
function nodeCompare2(c, key, offset) {
  while (c.tag === "ptr") {
    c.right = c.val;
    read2(c);
  }
  if (c.tag === "str") {
    const start = c.left;
    const byteLen = c.val;
    const { data } = c;
    const len = Math.min(byteLen, key.length - offset);
    for (let i = 0;i < len; i++) {
      const diff = data[start + i] - key[offset + i];
      if (diff !== 0)
        return { cmp: diff, offset: offset + i };
    }
    if (byteLen > key.length - offset)
      return { cmp: 1, offset: key.length };
    return { cmp: 0, offset: offset + byteLen };
  }
  if (c.tag === "hexstr" || c.tag === "b64str") {
    const str = readStr2(c);
    const strBytes = textEncoder4.encode(str);
    const len = Math.min(strBytes.length, key.length - offset);
    for (let i = 0;i < len; i++) {
      const diff = strBytes[i] - key[offset + i];
      if (diff !== 0)
        return { cmp: diff, offset: offset + i };
    }
    if (strBytes.length > key.length - offset)
      return { cmp: 1, offset: key.length };
    return { cmp: 0, offset: offset + strBytes.length };
  }
  if (c.tag === "ref") {
    return { cmp: NaN, offset };
  }
  if (c.tag === "chain") {
    let right = c.val;
    const left = c.left;
    while (right > left) {
      c.right = right;
      read2(c);
      right = c.left;
      const result = nodeCompare2(c, key, offset);
      if (result.cmp !== 0)
        return result;
      offset = result.offset;
    }
    return { cmp: 0, offset };
  }
  return { cmp: NaN, offset };
}
function strCompare2(c, target) {
  _cmp2.data = c.data;
  _cmp2.left = c.left;
  _cmp2.right = c.right;
  _cmp2.tag = c.tag;
  _cmp2.val = c.val;
  const { cmp, offset } = nodeCompare2(_cmp2, target, 0);
  if (cmp !== 0)
    return cmp;
  return offset < target.length ? -1 : 0;
}
function strEquals2(c, target) {
  return strCompare2(c, target) === 0;
}
function strHasPrefix2(c, prefix) {
  if (prefix.length === 0)
    return true;
  _cmp2.data = c.data;
  _cmp2.left = c.left;
  _cmp2.right = c.right;
  _cmp2.tag = c.tag;
  _cmp2.val = c.val;
  const { offset } = nodeCompare2(_cmp2, prefix, 0);
  return offset === prefix.length;
}
function readBinaryFixed(data, left, width) {
  let result = 0;
  for (let i = 0;i < width; i++) {
    result = result * 256 + data[left + i];
  }
  return result;
}
function seekChild2(c, container, index) {
  if (container.ixWidth === 0) {
    throw new Error("seekChild requires an indexed container");
  }
  if (index < 0 || index >= container.ixCount) {
    throw new RangeError(`seekChild: index ${index} out of range [0, ${container.ixCount})`);
  }
  const { data } = container;
  const { val: ixBase, ixWidth } = container;
  const entryLeft = ixBase + index * ixWidth;
  const delta = readBinaryFixed(data, entryLeft, ixWidth);
  c.data = data;
  c.right = ixBase - delta;
  read2(c);
}
function collectChildren2(container, offsets) {
  _cc2.data = container.data;
  let right = container.val;
  const end = container.left;
  let count = 0;
  while (right > end) {
    if (count >= offsets.length)
      offsets.push(right);
    else
      offsets[count] = right;
    count++;
    _cc2.right = right;
    read2(_cc2);
    right = _cc2.left;
  }
  return count;
}
function keyEquals2(target) {
  return strEquals2(_k2, target);
}
function findKey2(c, container, target) {
  if (container.tag !== "object")
    return false;
  if (typeof target === "string")
    target = prepareKey2(target);
  const { data } = container;
  _k2.data = data;
  if (container.ixWidth > 0 && container.ixCount > 0 && container.schema === 0) {
    let lo = 0, hi = container.ixCount;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      seekChild2(c, container, mid);
      const cmp = strCompare2(c, target);
      if (cmp < 0)
        lo = mid + 1;
      else
        hi = mid;
    }
    if (lo < container.ixCount) {
      seekChild2(c, container, lo);
      if (strEquals2(c, target)) {
        c.data = data;
        c.right = c.left;
        read2(c);
        return true;
      }
    }
    return false;
  }
  let right = container.val;
  const end = container.left;
  if (container.schema !== 0) {
    _s2.data = data;
    _s2.right = container.schema;
    read2(_s2);
    if (_s2.tag === "ptr") {
      _s2.right = _s2.val;
      read2(_s2);
    }
    let keyRight = _s2.val;
    const keyEnd = _s2.left;
    let valRight = container.val;
    if (_s2.tag === "object") {
      while (keyRight > keyEnd && valRight > end) {
        _k2.right = keyRight;
        read2(_k2);
        const matched = keyEquals2(target);
        _s2.data = data;
        _s2.right = _k2.left;
        read2(_s2);
        keyRight = _s2.left;
        if (matched) {
          c.data = data;
          c.right = valRight;
          read2(c);
          return true;
        }
        c.data = data;
        c.right = valRight;
        read2(c);
        valRight = c.left;
      }
    }
    if (_s2.tag === "array") {
      while (keyRight > keyEnd && valRight > end) {
        _k2.right = keyRight;
        read2(_k2);
        keyRight = _k2.left;
        if (keyEquals2(target)) {
          c.data = data;
          c.right = valRight;
          read2(c);
          return true;
        }
        c.data = data;
        c.right = valRight;
        read2(c);
        valRight = c.left;
      }
    }
    return false;
  }
  while (right > end) {
    _k2.right = right;
    read2(_k2);
    if (keyEquals2(target)) {
      c.data = data;
      c.right = _k2.left;
      read2(c);
      return true;
    }
    c.data = data;
    c.right = _k2.left;
    read2(c);
    right = c.left;
  }
  return false;
}
function findByPrefix2(c, container, prefix, visitor) {
  if (container.tag !== "object")
    return;
  if (typeof prefix === "string")
    prefix = prepareKey2(prefix);
  const { data } = container;
  if (container.schema !== 0)
    return;
  if (container.ixWidth > 0 && container.ixCount > 0) {
    let lo = 0, hi = container.ixCount;
    while (lo < hi) {
      const mid = lo + hi >>> 1;
      seekChild2(c, container, mid);
      const cmp = strCompare2(c, prefix);
      if (cmp < 0)
        lo = mid + 1;
      else
        hi = mid;
    }
    for (let i = lo;i < container.ixCount; i++) {
      seekChild2(c, container, i);
      const keyRight = c.right;
      if (!strHasPrefix2(c, prefix))
        break;
      _cc2.data = data;
      _cc2.right = keyRight;
      read2(_cc2);
      c.data = data;
      c.right = c.left;
      read2(c);
      if (visitor(_cc2, c) === false)
        return;
    }
    return;
  }
  _k2.data = data;
  let right = container.val;
  const end = container.left;
  while (right > end) {
    _k2.right = right;
    read2(_k2);
    const keyRight = right;
    if (strHasPrefix2(_k2, prefix)) {
      _cc2.data = data;
      _cc2.right = keyRight;
      read2(_cc2);
      c.data = data;
      c.right = _k2.left;
      read2(c);
      if (visitor(_cc2, c) === false)
        return;
    } else {
      c.data = data;
      c.right = _k2.left;
      read2(c);
    }
    right = c.left;
  }
}
function rawBytes2(c) {
  return c.data.subarray(c.left, c.right);
}
var HANDLE2 = Symbol("rxb.handle");
function _openContext2(buffer, refs, refNames) {
  const nodeMap = new WeakMap;
  const proxyCache = new Map;
  const scratch = makeCursor2(buffer);
  function snap(c) {
    return {
      data: c.data,
      right: c.right,
      tag: c.tag,
      val: c.val,
      left: c.left,
      ixWidth: c.ixWidth,
      ixCount: c.ixCount,
      schema: c.schema
    };
  }
  function resolveRef(refIndex) {
    if (!refs || !refNames)
      return;
    const name = refNames[refIndex];
    if (name === undefined)
      return;
    return name in refs ? refs[name] : undefined;
  }
  function resolveKeyStr(c) {
    const { left: savedLeft, right: savedRight, tag: savedTag, val: savedVal } = c;
    while (c.tag === "ptr") {
      c.right = c.val;
      read2(c);
    }
    let result;
    if (c.tag === "ref" && refs && refNames) {
      const val = resolveRef(c.val);
      result = typeof val === "string" ? val : resolveStr2(c);
    } else {
      result = resolveStr2(c);
    }
    c.left = savedLeft;
    c.right = savedRight;
    c.tag = savedTag;
    c.val = savedVal;
    return result;
  }
  function wrap(c) {
    while (c.tag === "ptr") {
      c.right = c.val;
      read2(c);
    }
    if (c.tag === "ref")
      return resolveRef(c.val);
    const cached = proxyCache.get(c.right);
    if (cached !== undefined)
      return cached;
    switch (c.tag) {
      case "int":
      case "float":
        return c.val;
      case "str":
      case "hexstr":
      case "b64str":
        return readStr2(c);
      case "chain":
        return resolveStr2(c);
      case "true":
        return true;
      case "false":
        return false;
      case "null":
        return null;
      case "undef":
        return;
    }
    const info = snap(c);
    const target = c.tag === "array" ? [] : Object.create(null);
    nodeMap.set(target, info);
    const proxy = new Proxy(target, handler);
    proxyCache.set(c.right, proxy);
    return proxy;
  }
  function childCount(info) {
    if (info._count !== undefined)
      return info._count;
    if (info.ixCount > 0)
      return info._count = info.ixCount;
    if (info.tag === "array") {
      ensureOffsets(info);
      return info._count;
    }
    let right = info.val, n = 0;
    while (right > info.left) {
      scratch.data = info.data;
      scratch.right = right;
      read2(scratch);
      right = scratch.left;
      n++;
    }
    return info._count = info.schema !== 0 ? n : n / 2;
  }
  function ensureOffsets(info) {
    if (!info._offsets) {
      info._offsets = [];
      info._count = collectChildren2(info, info._offsets);
    }
    return info._offsets;
  }
  function getChild(info, index) {
    if (index < 0 || index >= childCount(info))
      return;
    if (info.ixWidth > 0) {
      seekChild2(scratch, info, index);
      return wrap(scratch);
    }
    const offsets = ensureOffsets(info);
    scratch.data = info.data;
    scratch.right = offsets[index];
    read2(scratch);
    return wrap(scratch);
  }
  function getValue(info, key) {
    if (!info._keyMap && info.schema !== 0)
      ensureKeyMap(info);
    if (info._keyMap) {
      const valRight = info._keyMap.get(key);
      if (valRight === undefined)
        return;
      scratch.data = info.data;
      scratch.right = valRight;
      read2(scratch);
      return wrap(scratch);
    }
    scratch.data = info.data;
    if (findKey2(scratch, info, key))
      return wrap(scratch);
    return;
  }
  function ensureKeyMap(info) {
    if (info._keyMap) {
      return { keys: info._keys, map: info._keyMap };
    }
    const keys = [];
    const map = new Map;
    const kc = makeCursor2(info.data);
    if (info.schema !== 0) {
      const sc = makeCursor2(info.data);
      sc.right = info.schema;
      read2(sc);
      while (sc.tag === "ptr") {
        sc.right = sc.val;
        read2(sc);
      }
      if (sc.tag === "ref" && refs && refNames) {
        const refVal = resolveRef(sc.val);
        let valRight = info.val;
        const keyStrings = Array.isArray(refVal) ? refVal : refVal && typeof refVal === "object" ? Object.keys(refVal) : [];
        for (const name of keyStrings) {
          keys.push(name);
          map.set(name, valRight);
          scratch.data = info.data;
          scratch.right = valRight;
          read2(scratch);
          valRight = scratch.left;
        }
      } else {
        kc.data = sc.data;
        let valRight = info.val;
        if (sc.tag === "object") {
          let keyRight = sc.val;
          const keyEnd = sc.left;
          while (keyRight > keyEnd) {
            kc.right = keyRight;
            read2(kc);
            const nextRight = kc.left;
            const name = resolveKeyStr(kc);
            keys.push(name);
            map.set(name, valRight);
            scratch.data = info.data;
            scratch.right = valRight;
            read2(scratch);
            valRight = scratch.left;
            sc.right = nextRight;
            read2(sc);
            keyRight = sc.left;
          }
        } else if (sc.tag === "array") {
          let keyRight = sc.val;
          const keyEnd = sc.left;
          while (keyRight > keyEnd) {
            kc.right = keyRight;
            read2(kc);
            const name = resolveKeyStr(kc);
            keys.push(name);
            map.set(name, valRight);
            scratch.data = info.data;
            scratch.right = valRight;
            read2(scratch);
            valRight = scratch.left;
            keyRight = kc.left;
          }
        }
      }
    } else {
      let right = info.val;
      while (right > info.left) {
        kc.data = info.data;
        kc.right = right;
        read2(kc);
        const keyLeft = kc.left;
        const name = resolveKeyStr(kc);
        keys.push(name);
        map.set(name, keyLeft);
        kc.data = info.data;
        kc.right = keyLeft;
        read2(kc);
        right = kc.left;
      }
    }
    info._keys = keys;
    info._keyMap = map;
    return { keys, map };
  }
  const handler = {
    get(target, prop) {
      const info = nodeMap.get(target);
      if (prop === HANDLE2)
        return { data: info.data, right: info.right };
      if (prop === Symbol.iterator) {
        if (info.tag === "array") {
          return function* () {
            const n = childCount(info);
            for (let i = 0;i < n; i++)
              yield getChild(info, i);
          };
        }
        if (info.tag === "object") {
          return function* () {
            const ks = ensureKeyMap(info).keys;
            for (const k of ks)
              yield [k, getValue(info, k)];
          };
        }
        return;
      }
      if (typeof prop === "symbol")
        return;
      if (info.tag === "array") {
        if (prop === "length")
          return childCount(info);
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0)
          return getChild(info, idx);
        const method = Array.prototype[prop];
        if (typeof method === "function") {
          return function(...args) {
            const n = childCount(info);
            const arr = new Array(n);
            for (let i = 0;i < n; i++)
              arr[i] = getChild(info, i);
            return method.apply(arr, args);
          };
        }
        return;
      }
      if (info.tag === "object")
        return getValue(info, prop);
      return;
    },
    has(target, prop) {
      const info = nodeMap.get(target);
      if (prop === HANDLE2)
        return true;
      if (typeof prop === "symbol")
        return false;
      if (info.tag === "array") {
        if (prop === "length")
          return true;
        const idx = Number(prop);
        return Number.isInteger(idx) && idx >= 0 && idx < childCount(info);
      }
      if (info.tag === "object") {
        if (!info._keyMap && info.schema !== 0)
          ensureKeyMap(info);
        if (info._keyMap)
          return info._keyMap.has(prop);
        scratch.data = info.data;
        return findKey2(scratch, info, prop);
      }
      return false;
    },
    ownKeys(target) {
      const info = nodeMap.get(target);
      if (info.tag === "array") {
        const n = childCount(info);
        const ks = [];
        for (let i = 0;i < n; i++)
          ks.push(String(i));
        ks.push("length");
        return ks;
      }
      return ensureKeyMap(info).keys;
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === "symbol")
        return;
      const info = nodeMap.get(target);
      if (info.tag === "array") {
        if (prop === "length") {
          return { configurable: false, enumerable: false, value: childCount(info), writable: true };
        }
        const idx = Number(prop);
        if (typeof prop === "string" && Number.isInteger(idx) && idx >= 0 && idx < childCount(info)) {
          return { configurable: true, enumerable: true, value: getChild(info, idx) };
        }
        return;
      }
      if (info.tag === "object" && typeof prop === "string") {
        if (!info._keyMap && info.schema !== 0)
          ensureKeyMap(info);
        if (info._keyMap) {
          if (info._keyMap.has(prop)) {
            return { configurable: true, enumerable: true, value: getValue(info, prop) };
          }
        } else {
          scratch.data = info.data;
          if (findKey2(scratch, info, prop)) {
            return { configurable: true, enumerable: true, value: wrap(scratch) };
          }
        }
      }
      return;
    },
    set() {
      throw new TypeError("rxb data is read-only");
    },
    deleteProperty() {
      throw new TypeError("rxb data is read-only");
    }
  };
  function resolve(right) {
    scratch.data = buffer;
    scratch.right = right;
    read2(scratch);
    return wrap(scratch);
  }
  const root = resolve(buffer.length);
  return { root, resolve };
}
function open2(buffer, refs) {
  const refNames = refs ? Object.keys(refs).sort() : undefined;
  return _openContext2(buffer, refs, refNames).root;
}
function handle2(proxy) {
  if (proxy && typeof proxy === "object" && HANDLE2 in proxy) {
    return proxy[HANDLE2];
  }
  return;
}
function decode2(input, options) {
  return open2(input, options?.refs);
}
export {
  DEDUP_COMPLEXITY_LIMIT,
  INDEX_THRESHOLD,
  STRING_CHAIN_DELIMITER,
  STRING_CHAIN_THRESHOLD,
  TAG_CARET,
  TAG_COLON,
  TAG_COMMA,
  TAG_DOT,
  TAG_HASH,
  TAG_PLUS,
  TAG_SEMI,
  TAG_STAR,
  b64Parse,
  b64Read,
  b64Sizeof,
  b64Stringify,
  b64Write,
  b64chars,
  b64decodeTable,
  b64encodeTable,
  collectChildren,
  decode,
  encode,
  findByPrefix,
  findKey,
  fromZigZag,
  handle,
  inspect,
  isB64,
  makeCursor,
  makeKey,
  open,
  parse,
  prepareKey,
  rawBytes,
  read,
  readStr,
  resolveStr,
  collectChildren2 as rxbCollectChildren,
  decode2 as rxbDecode,
  encode2 as rxbEncode,
  findByPrefix2 as rxbFindByPrefix,
  findKey2 as rxbFindKey,
  handle2 as rxbHandle,
  makeCursor2 as rxbMakeCursor,
  open2 as rxbOpen,
  prepareKey2 as rxbPrepareKey,
  rawBytes2 as rxbRawBytes,
  read2 as rxbRead,
  readStr2 as rxbReadStr,
  resolveStr2 as rxbResolveStr,
  seekChild2 as rxbSeekChild,
  strCompare2 as rxbStrCompare,
  strEquals2 as rxbStrEquals,
  strHasPrefix2 as rxbStrHasPrefix,
  seekChild,
  splitNumber,
  strCompare,
  strEquals,
  strHasPrefix,
  stringify,
  toZigZag,
  tune,
  utf8Sort
};
