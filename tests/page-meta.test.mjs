import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { htmlForPage } from '../scripts/page-meta.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('public pages get their own title, description and canonical', () => {
  const page = htmlForPage(html, '/pricing/');
  assert.match(page, /<title>요금제 \| 하우스매니저 임대관리 프로그램<\/title>/);
  assert.match(page, /<meta name="description" content="건물 규모에 맞는/);
  assert.match(page, /<meta property="og:url" content="https:\/\/houserent365.com\/pricing"/);
  assert.match(page, /<link rel="canonical" href="https:\/\/houserent365.com\/pricing" \/>/);
});

test('home keeps index.html text, app screens are left alone', () => {
  const home = htmlForPage(html, '/');
  assert.match(home, /<link rel="canonical" href="https:\/\/houserent365.com\/" \/>/);
  assert.equal(home.match(/<title>[^<]*<\/title>/)[0], html.match(/<title>[^<]*<\/title>/)[0]);
  assert.equal(htmlForPage(html, '/app'), null);
  assert.equal(htmlForPage(html, '/admin/members'), null);
});
