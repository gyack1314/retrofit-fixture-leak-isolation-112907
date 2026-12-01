import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../run-case.mjs', import.meta.url));
const caseFile = fileURLToPath(new URL('../inputs/case.json', import.meta.url));
const casesDir = fileURLToPath(new URL('../cases/', import.meta.url));

test('默认运行内置案例并给出交付条件', () => {
  const got = spawnSync(process.execPath, [entry], { encoding: 'utf8' });
  assert.equal(got.status, 0, got.stderr);
  assert.match(got.stdout, /交付条件/);
  assert.match(got.stdout, /仍应打开复核的节点/);
  assert.match(got.stdout, /utility：具备恢复使用证据/);
  assert.match(got.stdout, /sink：不具备恢复使用证据/);
});

test('目录模式按文件名顺序分析多个合成柜型', () => {
  const got = spawnSync(process.execPath, [entry, casesDir], { encoding: 'utf8' });
  assert.equal(got.status, 0, got.stderr);
  assert.match(got.stdout, /gallery\.json/);
  assert.match(got.stdout, /可拆背板/);
});

test('--json 输出可机读报告', () => {
  const got = spawnSync(process.execPath, [entry, '--json', caseFile], { encoding: 'utf8' });
  assert.equal(got.status, 0, got.stderr);
  const report = JSON.parse(got.stdout);
  assert.equal(report.lines.sink.status, 'confirmed-source');
  assert.equal(report.lines.utility.status, 'cleared');
  assert.ok(report.handover.openRechecks.length > 0);
});

test('路径缺失或参数过多时报错退出', () => {
  const missing = spawnSync(process.execPath, [entry, '/no/such/case.json'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /找不到案例路径/);
  const tooMany = spawnSync(process.execPath, [entry, caseFile, caseFile], { encoding: 'utf8' });
  assert.equal(tooMany.status, 1);
  assert.match(tooMany.stderr, /用法/);
});
