import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// 이미 적용된 로컬 DB에서는 드러나지 않고 새 서버에 처음 설치할 때만 실패하는 문법 오류를 미리 잡는다.
const dir = new URL('../supabase/migrations/', import.meta.url);

test('every migration closes its $$ function bodies', () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql'))) {
    const sql = readFileSync(new URL(file, dir), 'utf8');
    assert.equal((sql.match(/\$\$/g) ?? []).length % 2, 0, `${file}: $$ count is odd`);
    sql.split('\n').forEach((line, index) => {
      const trimmed = line.trimEnd();
      assert.ok(!(/(^|AS )\$;?$/.test(trimmed) && !trimmed.includes('$$')), `${file}:${index + 1}: single $ instead of $$`);
    });
  }
});
