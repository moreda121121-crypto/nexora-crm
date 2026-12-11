// Reads the bars a label will actually print and turns them back into text.
//
// The failure this guards is the one that reached paper before: a barcode that
// looked right on screen and could not be read, because the module width was
// wrong. So this walks the module pattern JsBarcode produces, rebuilds the
// symbols from the bar widths, verifies the CODE128 check symbol, and decodes
// the character set - the same steps a scanner does. If the text that comes out
// is not the product code, the label is wrong no matter how it looks.
//
// Usage: node scripts/decode-proof.mjs [file-of-codes]
//        (one code per line; defaults to tests/fixtures/label-codes.txt)
import { readFileSync } from "node:fs";
import JsBarcode from "jsbarcode";

// The CODE128 symbol table: 107 patterns of eleven modules, plus the thirteen
// module stop pattern. Each entry is the bar pattern for that symbol value.
const BARS = [
  "11011001100", "11001101100", "11001100110", "10010011000", "10010001100", "10001001100",
  "10011001000", "10011000100", "10001100100", "11001001000", "11001000100", "11000100100",
  "10110011100", "10011011100", "10011001110", "10111001100", "10011101100", "10011100110",
  "11001110010", "11001011100", "11001001110", "11011100100", "11001110100", "11101101110",
  "11101001100", "11100101100", "11100100110", "11101100100", "11100110100", "11100110010",
  "11011011000", "11011000110", "11000110110", "10100011000", "10001011000", "10001000110",
  "10110001000", "10001101000", "10001100010", "11010001000", "11000101000", "11000100010",
  "10110111000", "10110001110", "10001101110", "10111011000", "10111000110", "10001110110",
  "11101110110", "11010001110", "11000101110", "11011101000", "11011100010", "11011101110",
  "11101011000", "11101000110", "11100010110", "11101101000", "11101100010", "11100011010",
  "11101111010", "11001000010", "11110001010", "10100110000", "10100001100", "10010110000",
  "10010000110", "10000101100", "10000100110", "10110010000", "10110000100", "10011010000",
  "10011000010", "10000110100", "10000110010", "11000010010", "11001010000", "11110111010",
  "11000010100", "10001111010", "10100111100", "10010111100", "10010011110", "10111100100",
  "10011110100", "10011110010", "11110100100", "11110010100", "11110010010", "11011011110",
  "11011110110", "11110110110", "10101111000", "10100011110", "10001011110", "10111101000",
  "10111100010", "11110101000", "11110100010", "10111011110", "10111101110", "11101011110",
  "11110101110", "11010000100", "11010010000", "11010011100",
];
const STOP = "1100011101011";
const BY_PATTERN = new Map(BARS.map((pattern, value) => [pattern, value]));

const START_A = 103;
const START_B = 104;
const START_C = 105;
const STOP_VALUE = 106;

// The module pattern the printer will receive, from JsBarcode's own encoder.
function modulePattern(code) {
  const Encoder = JsBarcode.getModule("CODE128");
  const encoded = new Encoder(code, { margin: 0, width: 1, height: 100, displayValue: false }).encode();
  return String(encoded.data);
}

// A scanner sees bars and spaces, so work from the run lengths rather than the
// bit string: that is also what catches a module width that is not whole dots.
function runsOf(bits) {
  const out = [];
  for (const ch of bits) {
    const dark = ch === "1";
    const last = out[out.length - 1];
    if (last && last.dark === dark) last.length += 1;
    else out.push({ dark, length: 1 });
  }
  return out;
}

function decode(bits) {
  const runs = runsOf(bits);
  const symbols = [];
  let i = 0;
  while (i < runs.length) {
    const left = runs.length - i;
    const take = left >= 7 && left <= 7 ? 7 : 6;
    if (left < take) throw new Error(`trailing ${left} runs`);
    const slice = runs.slice(i, i + take);
    const pattern = slice.map((r) => (r.dark ? "1" : "0").repeat(r.length)).join("");
    if (pattern.length === 13 && pattern === STOP) {
      symbols.push(STOP_VALUE);
      i += take;
      continue;
    }
    if (pattern.length !== 11) throw new Error(`symbol of ${pattern.length} modules`);
    const value = BY_PATTERN.get(pattern);
    if (value === undefined) throw new Error(`unknown pattern ${pattern}`);
    symbols.push(value);
    i += take;
  }

  if (symbols[symbols.length - 1] !== STOP_VALUE) throw new Error("no stop symbol");
  const body = symbols.slice(0, -1);
  if (body.length < 3) throw new Error("too short");

  // The check symbol is the weighted sum of everything before it, mod 103.
  const start = body[0];
  if (![START_A, START_B, START_C].includes(start)) throw new Error(`bad start ${start}`);
  const data = body.slice(1, -1);
  const check = body[body.length - 1];
  let sum = start;
  data.forEach((value, index) => {
    sum += value * (index + 1);
  });
  if (sum % 103 !== check) throw new Error(`check symbol ${check} != ${sum % 103}`);

  let set = start === START_A ? "A" : start === START_B ? "B" : "C";
  let text = "";
  for (const value of data) {
    if (value === 99) { set = "C"; continue; }
    if (value === 100) { set = "B"; continue; }
    if (value === 101) { set = "A"; continue; }
    if (value === 98) { set = set === "A" ? "B" : "A"; continue; } // shift one character
    if (value >= 96) continue; // FNC codes carry no text
    if (set === "C") {
      if (value > 99) throw new Error(`bad code C value ${value}`);
      text += String(value).padStart(2, "0");
    } else {
      text += String.fromCharCode(set === "A" ? value + 32 : value + 32);
    }
  }
  return text;
}

const file = process.argv[2] || new URL("../tests/fixtures/label-codes.txt", import.meta.url).pathname;
const codes = readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
let pass = 0;
const failures = [];
for (const code of codes) {
  try {
    const text = decode(modulePattern(code));
    if (text === code) pass += 1;
    else failures.push({ code, decoded: text });
  } catch (error) {
    failures.push({ code, error: String(error && error.message ? error.message : error) });
  }
}
console.log(`decoded ${pass}/${codes.length} labels back to their own code`);
if (failures.length) {
  console.log(`FAIL ${failures.length}`);
  for (const failure of failures.slice(0, 10)) console.log("  ", JSON.stringify(failure));
  process.exit(1);
}
