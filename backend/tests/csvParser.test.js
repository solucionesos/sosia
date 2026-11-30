import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseBool, parseIntSafe } from '../src/utils/csvParser.js';

describe('CSV Parser (RFC-4180)', () => {
  it('parses standard and multiline quoted fields with escaped quotes', () => {
    const sample = [
      'username,company_name,custom_instructions,active,token_limit',
      'solucionesos,Soluciones OS,,true,0',
      'tactica,Tactica Web,"Line 1\nLine ""2""\nLine 3",false,1000000',
    ].join('\n');

    const rows = parseCsv(sample);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].username, 'solucionesos');
    assert.equal(parseBool(rows[0].active), true);
    assert.equal(rows[1].username, 'tactica');
    assert.equal(rows[1].custom_instructions, 'Line 1\nLine "2"\nLine 3');
    assert.equal(parseBool(rows[1].active), false);
    assert.equal(parseIntSafe(rows[1].token_limit), 1000000);
  });
});
