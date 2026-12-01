import { PDFFont } from 'pdf-lib';

export interface MathFonts {
  regular: PDFFont; // /F1 Helvetica
  italic: PDFFont; // /F3 HelveticaOblique
  symbol: PDFFont; // /F4 Symbol
}

export interface TextSegment {
  kind: 'text' | 'math';
  value: string;
}

/**
 * Split a line into alternating plain text and inline $...$ math segments.
 * Escaped \$ is treated as a literal dollar sign.
 */
export function splitInlineMath(input: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let i = 0;
  let buf = '';

  const flushText = () => {
    if (buf.length > 0) {
      segments.push({ kind: 'text', value: buf });
      buf = '';
    }
  };

  while (i < input.length) {
    if (input[i] === '\\' && input[i + 1] === '$') {
      buf += '$';
      i += 2;
      continue;
    }
    if (input[i] === '$') {
      // Find closing unescaped $
      let j = i + 1;
      let found = -1;
      while (j < input.length) {
        if (input[j] === '\\' && input[j + 1] === '$') {
          j += 2;
          continue;
        }
        if (input[j] === '$') {
          found = j;
          break;
        }
        j++;
      }
      if (found > i + 1) {
        flushText();
        segments.push({ kind: 'math', value: input.slice(i + 1, found) });
        i = found + 1;
        continue;
      }
    }
    buf += input[i];
    i++;
  }
  flushText();
  return segments;
}

// Adobe Symbol font character codes (single-byte encoding in PDF StandardFonts.Symbol)
const SYMBOL_MAP: Record<string, string> = {
  // Lowercase Greek
  alpha: 'a',
  beta: 'b',
  chi: 'c',
  delta: 'd',
  epsilon: 'e',
  varepsilon: 'e',
  phi: 'f',
  varphi: 'j',
  gamma: 'g',
  eta: 'h',
  iota: 'i',
  kappa: 'k',
  lambda: 'l',
  mu: 'm',
  nu: 'n',
  omicron: 'o',
  pi: 'p',
  theta: 'q',
  vartheta: 'J',
  rho: 'r',
  varrho: 'r',
  sigma: 's',
  varsigma: 'V',
  tau: 't',
  upsilon: 'u',
  omega: 'w',
  xi: 'x',
  psi: 'y',
  zeta: 'z',
  // Uppercase Greek
  Gamma: 'G',
  Delta: 'D',
  Theta: 'Q',
  Lambda: 'L',
  Xi: 'X',
  Pi: 'P',
  Sigma: 'S',
  Upsilon: 'U',
  Phi: 'F',
  Psi: 'Y',
  Omega: 'W',
  // Operators, relations, arrows (Symbol font octal/char codes)
  le: '\xA3',
  leq: '\xA3',
  ge: '\xB3',
  geq: '\xB3',
  ne: '\xB9',
  neq: '\xB9',
  approx: '\xBB',
  equiv: '\xBA',
  propto: '\xB5',
  sim: '~',
  pm: '\xB1',
  times: '\xB4',
  cdot: '\xD7',
  div: '\xB8',
  infty: '\xA5',
  partial: '\xB6',
  nabla: '\xD1',
  in: '\xCE',
  notin: '\xCF',
  subset: '\xCC',
  subseteq: '\xCD',
  supset: '\xC9',
  supseteq: '\xCA',
  cup: '\xC8',
  cap: '\xC7',
  emptyset: '\xC6',
  varnothing: '\xC6',
  forall: '"',
  exists: '$',
  neg: '\xD8',
  lnot: '\xD8',
  land: '\xD9',
  wedge: '\xD9',
  lor: '\xDA',
  vee: '\xDA',
  to: '\xAE',
  rightarrow: '\xAE',
  leftarrow: '\xAC',
  leftrightarrow: '\xAB',
  Rightarrow: '\xDE',
  Leftarrow: '\xDC',
  Leftrightarrow: '\xDB',
  iff: '\xDB',
  sum: '\xE5',
  prod: '\xD5',
  int: '\xF2',
  dots: '\xBC',
  ldots: '\xBC',
  cdots: '\xBC',
  perp: '^',
  angle: '\xD0',
  circ: '\xB0',
  degree: '\xB0',
};

const REGULAR_FUNCS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'arg',
  'det',
  'dim',
  'ker',
  'Pr',
  'gcd',
  'mod',
]);

type MathNode =
  | { type: 'glyph'; text: string; font: 'regular' | 'italic' | 'symbol' }
  | { type: 'seq'; items: MathNode[] }
  | { type: 'script'; base: MathNode; sup?: MathNode; sub?: MathNode }
  | { type: 'frac'; num: MathNode; den: MathNode }
  | { type: 'sqrt'; inner: MathNode };

function parseMathGroup(src: string, pos: number): [MathNode, number] {
  while (pos < src.length && /\s/.test(src[pos])) pos++;
  if (pos >= src.length) {
    return [{ type: 'seq', items: [] }, pos];
  }
  if (src[pos] === '{') {
    const items: MathNode[] = [];
    pos++;
    while (pos < src.length && src[pos] !== '}') {
      const [node, next] = parseMathAtom(src, pos);
      items.push(node);
      pos = next;
    }
    if (pos < src.length && src[pos] === '}') pos++;
    return [{ type: 'seq', items }, pos];
  }
  return parseMathAtom(src, pos, false);
}

function parseMathAtom(
  src: string,
  pos: number,
  allowScripts = true
): [MathNode, number] {
  while (pos < src.length && /\s/.test(src[pos])) pos++;
  if (pos >= src.length) {
    return [{ type: 'seq', items: [] }, pos];
  }

  let base: MathNode;
  const ch = src[pos];

  if (ch === '{') {
    [base, pos] = parseMathGroup(src, pos);
  } else if (ch === '\\') {
    pos++;
    if (pos >= src.length) {
      base = { type: 'glyph', text: '\\', font: 'regular' };
    } else if (!/[a-zA-Z]/.test(src[pos])) {
      const sym = src[pos++];
      if (sym === ',' || sym === ';' || sym === ':' || sym === ' ') {
        base = { type: 'glyph', text: ' ', font: 'regular' };
      } else if (sym === '!') {
        base = { type: 'seq', items: [] };
      } else {
        base = { type: 'glyph', text: sym, font: 'regular' };
      }
    } else {
      let cmd = '';
      while (pos < src.length && /[a-zA-Z]/.test(src[pos])) {
        cmd += src[pos++];
      }
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const [num, p1] = parseMathGroup(src, pos);
        const [den, p2] = parseMathGroup(src, p1);
        base = { type: 'frac', num, den };
        pos = p2;
      } else if (cmd === 'sqrt') {
        const [inner, p1] = parseMathGroup(src, pos);
        base = { type: 'sqrt', inner };
        pos = p1;
      } else if (
        cmd === 'text' ||
        cmd === 'mathrm' ||
        cmd === 'mathbf' ||
        cmd === 'operatorname'
      ) {
        const [inner, p1] = parseMathGroup(src, pos);
        base = forceRegular(inner);
        pos = p1;
      } else if (cmd === 'left' || cmd === 'right' || cmd === 'big' || cmd === 'Big') {
        // Consume delimiter token right after \left / \right
        while (pos < src.length && /\s/.test(src[pos])) pos++;
        if (pos < src.length && src[pos] === '.') {
          pos++;
          base = { type: 'seq', items: [] };
        } else if (pos < src.length && src[pos] === '\\') {
          pos++;
          const d = src[pos++] ?? '';
          base = { type: 'glyph', text: d, font: 'regular' };
        } else if (pos < src.length) {
          base = { type: 'glyph', text: src[pos++], font: 'regular' };
        } else {
          base = { type: 'seq', items: [] };
        }
      } else if (cmd === 'quad') {
        base = { type: 'glyph', text: '  ', font: 'regular' };
      } else if (cmd === 'qquad') {
        base = { type: 'glyph', text: '    ', font: 'regular' };
      } else if (SYMBOL_MAP[cmd] !== undefined) {
        const isOp = [
          'le',
          'leq',
          'ge',
          'geq',
          'ne',
          'neq',
          'approx',
          'equiv',
          'propto',
          'sim',
          'pm',
          'times',
          'cdot',
          'div',
          'to',
          'rightarrow',
          'leftarrow',
          'leftrightarrow',
          'Rightarrow',
          'Leftarrow',
          'Leftrightarrow',
          'iff',
          'in',
          'notin',
          'subset',
          'subseteq',
          'cup',
          'cap',
        ].includes(cmd);
        const symGlyph: MathNode = {
          type: 'glyph',
          text: SYMBOL_MAP[cmd],
          font: 'symbol',
        };
        if (isOp) {
          base = {
            type: 'seq',
            items: [
              { type: 'glyph', text: ' ', font: 'regular' },
              symGlyph,
              { type: 'glyph', text: ' ', font: 'regular' },
            ],
          };
        } else {
          base = symGlyph;
        }
      } else if (REGULAR_FUNCS.has(cmd)) {
        base = { type: 'glyph', text: cmd, font: 'regular' };
      } else {
        base = { type: 'glyph', text: cmd, font: 'regular' };
      }
    }
  } else {
    pos++;
    if (/[a-zA-Z]/.test(ch)) {
      base = { type: 'glyph', text: ch, font: 'italic' };
    } else if (ch === '-' || ch === '+' || ch === '=' || ch === '<' || ch === '>') {
      base = { type: 'glyph', text: ` ${ch} `, font: 'regular' };
    } else {
      base = { type: 'glyph', text: ch, font: 'regular' };
    }
  }

  if (!allowScripts) {
    return [base, pos];
  }

  // Attach ^ and _ scripts to base
  let sup: MathNode | undefined;
  let sub: MathNode | undefined;
  while (pos < src.length) {
    let peek = pos;
    while (peek < src.length && /\s/.test(src[peek])) peek++;
    if (src[peek] === '^' && !sup) {
      [sup, pos] = parseMathGroup(src, peek + 1);
    } else if (src[peek] === '_' && !sub) {
      [sub, pos] = parseMathGroup(src, peek + 1);
    } else {
      break;
    }
  }

  if (sup || sub) {
    return [{ type: 'script', base, sup, sub }, pos];
  }
  return [base, pos];
}

function forceRegular(node: MathNode): MathNode {
  if (node.type === 'glyph') {
    return node.font === 'italic' ? { ...node, font: 'regular' } : node;
  }
  if (node.type === 'seq') {
    return { type: 'seq', items: node.items.map(forceRegular) };
  }
  return node;
}

function parseMath(expr: string): MathNode {
  const items: MathNode[] = [];
  let pos = 0;
  while (pos < expr.length) {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
    if (pos >= expr.length) break;
    const [node, next] = parseMathAtom(expr, pos);
    items.push(node);
    pos = next;
  }
  return { type: 'seq', items };
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(3)).toString() : '0';
}

function escapePdfBytes(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    const ch = str[i];
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += '\\' + ch;
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code <= 255) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += '?';
    }
  }
  return out;
}

function fontFor(
  kind: 'regular' | 'italic' | 'symbol',
  fonts: MathFonts
): { font: PDFFont; name: string } {
  if (kind === 'italic') return { font: fonts.italic, name: '/F3' };
  if (kind === 'symbol') return { font: fonts.symbol, name: '/F4' };
  return { font: fonts.regular, name: '/F1' };
}

function measureMathNode(
  node: MathNode,
  size: number,
  fonts: MathFonts
): number {
  switch (node.type) {
    case 'glyph': {
      const { font } = fontFor(node.font, fonts);
      try {
        return font.widthOfTextAtSize(node.text, size);
      } catch {
        return node.text.length * size * 0.55;
      }
    }
    case 'seq':
      return node.items.reduce(
        (acc, item) => acc + measureMathNode(item, size, fonts),
        0
      );
    case 'script': {
      const baseW = measureMathNode(node.base, size, fonts);
      const subSize = size * 0.7;
      const supW = node.sup ? measureMathNode(node.sup, subSize, fonts) : 0;
      const subW = node.sub ? measureMathNode(node.sub, subSize, fonts) : 0;
      return baseW + Math.max(supW, subW) + size * 0.06;
    }
    case 'frac': {
      const fracSize = size * 0.76;
      const numW = measureMathNode(node.num, fracSize, fonts);
      const denW = measureMathNode(node.den, fracSize, fonts);
      return Math.max(numW, denW) + size * 0.3;
    }
    case 'sqrt': {
      const innerW = measureMathNode(node.inner, size, fonts);
      return size * 0.55 + innerW + size * 0.12;
    }
  }
}

function renderMathNode(
  node: MathNode,
  x: number,
  baselineY: number,
  size: number,
  fonts: MathFonts,
  colorRgb: [number, number, number],
  ops: string[],
  used: { regular: boolean; italic: boolean; symbol: boolean }
): number {
  const [r, g, b] = colorRgb;
  switch (node.type) {
    case 'glyph': {
      const { font, name } = fontFor(node.font, fonts);
      used[node.font] = true;
      ops.push('BT');
      ops.push(`${name} ${fmt(size)} Tf`);
      ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      ops.push(
        `1 0 0 1 ${fmt(x)} ${fmt(baselineY)} Tm (${escapePdfBytes(node.text)}) Tj`
      );
      ops.push('ET');
      try {
        return font.widthOfTextAtSize(node.text, size);
      } catch {
        return node.text.length * size * 0.55;
      }
    }
    case 'seq': {
      let curX = x;
      for (const item of node.items) {
        curX += renderMathNode(
          item,
          curX,
          baselineY,
          size,
          fonts,
          colorRgb,
          ops,
          used
        );
      }
      return curX - x;
    }
    case 'script': {
      const baseW = renderMathNode(
        node.base,
        x,
        baselineY,
        size,
        fonts,
        colorRgb,
        ops,
        used
      );
      const subSize = size * 0.7;
      let supW = 0;
      let subW = 0;
      if (node.sup) {
        supW = renderMathNode(
          node.sup,
          x + baseW + size * 0.03,
          baselineY + size * 0.36,
          subSize,
          fonts,
          colorRgb,
          ops,
          used
        );
      }
      if (node.sub) {
        subW = renderMathNode(
          node.sub,
          x + baseW + size * 0.03,
          baselineY - size * 0.22,
          subSize,
          fonts,
          colorRgb,
          ops,
          used
        );
      }
      return baseW + Math.max(supW, subW) + size * 0.06;
    }
    case 'frac': {
      const fracSize = size * 0.76;
      const numW = measureMathNode(node.num, fracSize, fonts);
      const denW = measureMathNode(node.den, fracSize, fonts);
      const barW = Math.max(numW, denW) + size * 0.16;
      const totalW = barW + size * 0.14;
      const barX = x + size * 0.07;
      const barY = baselineY + size * 0.28;

      // Numerator centered above bar
      renderMathNode(
        node.num,
        barX + (barW - numW) / 2,
        barY + size * 0.16,
        fracSize,
        fonts,
        colorRgb,
        ops,
        used
      );
      // Fraction bar
      ops.push('q');
      ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(Math.max(0.5, size * 0.06))} w`);
      ops.push(`${fmt(barX)} ${fmt(barY)} m ${fmt(barX + barW)} ${fmt(barY)} l S`);
      ops.push('Q');
      // Denominator centered below bar
      renderMathNode(
        node.den,
        barX + (barW - denW) / 2,
        barY - fracSize * 0.88,
        fracSize,
        fonts,
        colorRgb,
        ops,
        used
      );
      return totalW;
    }
    case 'sqrt': {
      const innerW = measureMathNode(node.inner, size, fonts);
      const radW = size * 0.52;
      const topY = baselineY + size * 0.82;
      const strokeW = Math.max(0.5, size * 0.065);
      // Vector radical sign + overbar
      ops.push('q');
      ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(strokeW)} w 1 J 1 j`);
      ops.push(
        `${fmt(x + radW * 0.1)} ${fmt(baselineY + size * 0.35)} m`,
        `${fmt(x + radW * 0.42)} ${fmt(baselineY - size * 0.04)} l`,
        `${fmt(x + radW * 0.92)} ${fmt(topY)} l`,
        `${fmt(x + radW + innerW + size * 0.06)} ${fmt(topY)} l S`
      );
      ops.push('Q');
      renderMathNode(
        node.inner,
        x + radW + size * 0.02,
        baselineY,
        size,
        fonts,
        colorRgb,
        ops,
        used
      );
      return radW + innerW + size * 0.12;
    }
  }
}

interface InlineRun {
  kind: 'text' | 'math';
  text?: string;
  ast?: MathNode;
  width: number;
}

/**
 * Wrap and render a comment containing plain text + inline $...$ LaTeX math
 * directly into PDF content stream operators.
 */
export function renderRichTextToPdfOps(
  rawText: string,
  sanitizePlain: (s: string) => string,
  startX: number,
  topBaselineY: number,
  maxWidth: number,
  fontSize: number,
  lineHeight: number,
  fonts: MathFonts,
  colorRgb: [number, number, number]
): {
  ops: string[];
  usedRegular: boolean;
  usedItalic: boolean;
  usedSymbol: boolean;
} {
  const effectiveMaxWidth = Math.max(maxWidth, fontSize * 2);
  const paragraphs = rawText.split(/\r?\n/);
  const wrappedLines: InlineRun[][] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      wrappedLines.push([]);
      continue;
    }

    const segments = splitInlineMath(para);
    const tokens: InlineRun[] = [];

    for (const seg of segments) {
      if (seg.kind === 'math') {
        const ast = parseMath(seg.value);
        const w = measureMathNode(ast, fontSize, fonts);
        tokens.push({ kind: 'math', ast, width: w });
      } else {
        const safe = sanitizePlain(seg.value);
        const parts = safe.split(/(\s+)/).filter((p) => p.length > 0);
        for (const p of parts) {
          tokens.push({
            kind: 'text',
            text: p,
            width: fonts.regular.widthOfTextAtSize(p, fontSize),
          });
        }
      }
    }

    let curLine: InlineRun[] = [];
    let curW = 0;
    for (const tok of tokens) {
      if (curLine.length > 0 && curW + tok.width > effectiveMaxWidth) {
        wrappedLines.push(curLine);
        if (tok.kind === 'text' && tok.text && /^\s+$/.test(tok.text)) {
          curLine = [];
          curW = 0;
        } else {
          curLine = [tok];
          curW = tok.width;
        }
      } else {
        curLine.push(tok);
        curW += tok.width;
      }
    }
    if (curLine.length > 0) {
      wrappedLines.push(curLine);
    }
  }

  const ops: string[] = [];
  const used = { regular: false, italic: false, symbol: false };
  const [r, g, b] = colorRgb;

  wrappedLines.forEach((line, lineIdx) => {
    const baselineY = topBaselineY - lineIdx * lineHeight;
    if (baselineY < -fontSize * 0.5) return;
    let curX = startX;
    for (const run of line) {
      if (run.kind === 'text' && run.text !== undefined) {
        used.regular = true;
        ops.push('BT');
        ops.push(`/F1 ${fmt(fontSize)} Tf`);
        ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
        ops.push(
          `1 0 0 1 ${fmt(curX)} ${fmt(baselineY)} Tm (${escapePdfBytes(
            run.text
          )}) Tj`
        );
        ops.push('ET');
        curX += run.width;
      } else if (run.kind === 'math' && run.ast) {
        curX += renderMathNode(
          run.ast,
          curX,
          baselineY,
          fontSize,
          fonts,
          colorRgb,
          ops,
          used
        );
      }
    }
  });

  return {
    ops,
    usedRegular: used.regular,
    usedItalic: used.italic,
    usedSymbol: used.symbol,
  };
}
