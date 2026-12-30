import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../../../packages/shared/src/ipo-display.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
} }).outputText;
const lib = {};
new Function('exports', output)(lib);

for (const language of ['fr', 'en']) {
  const fr = language === 'fr';
  const normal = lib.filingValues(language, false);
  const exact = lib.filingValues(language, true);
  const decimal = text => fr ? text.replace('.', ',') : text;
  const absent = fr ? 'N/D' : 'N/A';
  const currency = fr ? '— devise non fournie' : '— currency unavailable';

  test(language + ': a missing quantity or price is distinct from zero and small signed values', () => {
    for (const x of [null, undefined, NaN, Infinity, -Infinity]) {
      assert.equal(normal.number(x), absent);
      assert.equal(exact.money(x, 'CAD'), absent);
    }
    assert.equal(normal.money(0, ' USD ', false), decimal('0.00 USD'));
    assert.equal(normal.number(-0), '0');
    assert.equal(normal.number(0.004), decimal('<0.01'));
    assert.equal(normal.number(-0.004), decimal('−<0.01'));
    assert.equal(normal.number(0.01), decimal('0.01'));
    assert.equal(normal.number(1.23456), decimal('1.23'));
    assert.equal(exact.number(0.004), decimal('0.004'));
    assert.equal(exact.number(-0.004), decimal('-0.004'));
  });

  test(language + ': no market fallback for unknown currency and no reduction of exact values', () => {
    for (const code of [undefined, null, '', '   ']) {
      assert.equal(normal.money(1.23456, code, false), decimal('1.23 ') + currency);
      assert.equal(exact.money(1.23456, code, false), decimal('1.23456 ') + currency);
    }
    const row = Object.freeze({listing:'FXT', low:1.23456, high:2, currency:'USD'});
    assert.equal(normal.range(row), fr ? 'FXT: 1,23–2,00 USD' : 'FXT: 1.23–2.00 USD');
    assert.equal(exact.range(row), fr ? 'FXT: 1,23456–2 USD' : 'FXT: 1.23456–2 USD');
    const money = 1_935_000.12345;
    assert.match(normal.money(money, 'CAD'), fr ? /^1,94\s*M CAD$/ : /^1\.94M CAD$/);
    assert.match(exact.money(money, 'CAD'), fr ? /^1\s935\s000,12345 CAD$/ : /^1,935,000\.12345 CAD$/);
  });

  test(language + ': exact mode round-trips the available numeric precision', () => {
    for (const n of [1.234567891234567, -0.00000000042, 0, Number.EPSILON, 0.1 + 0.2, 99_999_999_999.115]) {
      const text = exact.number(n);
      const canonical = fr ? text.replace(/\s/g, '').replace(',', '.') : text.replace(/,/g,'');
      assert.equal(Number(canonical), n);
    }
  });
}
