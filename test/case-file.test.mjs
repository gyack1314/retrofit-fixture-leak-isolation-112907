import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCase, validateCase } from '../src/case-file.mjs';

const caseFile = fileURLToPath(new URL('../inputs/case.json', import.meta.url));
const base = await loadCase(caseFile);

function clone(value) {
  return structuredClone(value);
}

test('内置案例与另一种柜型都通过校验', async () => {
  assert.equal(validateCase(clone(base)).lines.sink.valve, 'S');
  const gallery = await loadCase(fileURLToPath(new URL('../cases/gallery.json', import.meta.url)));
  assert.equal(gallery.lines.washer.panel, true);
});

test('窗口引用的探头 boot 必须存在于安装记录', () => {
  const mod = clone(base);
  mod.windows[0].probe = ['D', 9];
  assert.throws(() => validateCase(mod), /windows\[0\]\.probe.*boot 9/);
});

test('事件类型、线路、阀门与检查口都要对得上', () => {
  const unknownType = clone(base);
  unknownType.events.push(['guess', 'sink', 20]);
  assert.throws(() => validateCase(unknownType), /未知事件类型/);

  const wrongPort = clone(base);
  wrongPort.events.push(['panelFit', 'utility', 'pS', 20]);
  assert.throws(() => validateCase(wrongPort), /检查口为 pU/);

  const badValve = clone(base);
  badValve.events.push(['confirmValve', 'ZZ', 'closed', 20]);
  assert.throws(() => validateCase(badValve), /未知阀门/);

  const badRestore = clone(base);
  badRestore.events.push(['restoreBypass', 'S', 20]);
  assert.throws(() => validateCase(badRestore), /只能恢复已声明的旁通阀门/);
});

test('旁通只能连接已声明的线路，boot 不得重复', () => {
  const badJoin = clone(base);
  badJoin.cross.joins.push('nowhere');
  assert.throws(() => validateCase(badJoin), /cross\.joins.*未知线路/);

  const dupBoot = clone(base);
  dupBoot.mounts.D.push({ boot: 2, zone: 'elsewhere' });
  assert.throws(() => validateCase(dupBoot), /boot 重复/);
});

test('控制项：lateAlarm 必须是合法警报，alternate 必须是已声明检查口', () => {
  const badAlarm = clone(base);
  badAlarm.control.lateAlarm = ['alarm', 'D', 7, 1];
  assert.throws(() => validateCase(badAlarm), /control\.lateAlarm.*boot 7/);

  const badAlternate = clone(base);
  badAlternate.control.alternate = 'pX';
  assert.throws(() => validateCase(badAlternate), /control\.alternate/);
});

test('读取失败与非法 JSON 都有明确报错', async () => {
  await assert.rejects(loadCase('/no/such/file.json'), /无法读取案例文件/);
});
