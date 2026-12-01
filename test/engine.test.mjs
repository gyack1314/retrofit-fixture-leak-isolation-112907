import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCase } from '../src/case-file.mjs';
import { analyze } from '../src/engine.mjs';

const caseFile = fileURLToPath(new URL('../inputs/case.json', import.meta.url));
const galleryFile = fileURLToPath(new URL('../cases/gallery.json', import.meta.url));

const base = await loadCase(caseFile);
const gallery = await loadCase(galleryFile);
const report = analyze(base, { name: 'case' });
const galleryReport = analyze(gallery, { name: 'gallery' });

function clone(value) {
  return structuredClone(value);
}

test('湿敏片按 boot 区分当前托盘与上一个安装位置，警报归到曾看见的湿区', () => {
  const [first] = report.alarms;
  assert.equal(first.zone, 'tray');
  assert.equal(first.currentMount, false, 'boot 1 是上一个安装位置（当前为 boot 2 → common）');
  assert.equal(report.zones.tray.alarms, 1);
  assert.equal(report.zones.common.alarms, 0, '警报不得挂到探头当前所在的 common 区');
});

test('迟到警报按同样的 boot 归位，不重复计湿区', () => {
  const late = report.controls.lateAlarm;
  assert.equal(late.zone, 'tray');
  assert.equal(late.currentMount, false);
  assert.equal(late.duplicate, true);
  assert.equal(report.zones.tray.alarms, 1);
});

test('残留排出中的湿度下降不能当作线路无漏', () => {
  const clean = report.windows.find(w => w.id === 'clean');
  assert.equal(clean.outcome, 'observe');
  assert.equal(clean.net, -2);
  const watch = galleryReport.windows.find(w => w.id === 'basinWatch');
  assert.equal(watch.outcome, 'residual-draining');
  assert.ok(watch.tested.includes('basin'), '窗口确实在试 basin');
  assert.ok(!galleryReport.lines.basin.evidence.some(e => e.type === 'cleared'), 'basin 不得因残留下降被判无漏');
});

test('旁通未知时不能定位到某一路，共通区保留多个可能来源', () => {
  const unclear = report.windows.find(w => w.id === 'unclear');
  assert.equal(unclear.outcome, 'moisture-observed');
  assert.deepEqual(unclear.tested, ['sink', 'utility']);
  assert.equal(unclear.scope, 'unresolved-bypass');
  const common = report.handover.openRechecks.find(r => r.kind === 'zone-shared' && r.node === 'common');
  assert.ok(common, '共通区应保留在复核清单');
  assert.deepEqual(common.attribution.map(a => a.line), ['sink', 'utility']);
});

test('确认阀位 + 干基线的独立试水可交还干区，testAsk 本身不算证据', () => {
  const isolated = report.windows.find(w => w.id === 'isolated');
  assert.equal(isolated.outcome, 'clear');
  assert.equal(isolated.isolation, 'confirmed');
  const plan = report.opsLog.find(o => o.category === '计划隔离');
  assert.equal(plan.line, 'utility');
  assert.equal(plan.formedEvidence, false, 'testAsk 只是计划，实际窗口并未形成独立证据');
  const acceptance = report.acceptances.find(a => a.line === 'utility');
  assert.equal(acceptance.justified, true);
});

test('缺少 confirmValve 时独立证据不成立', () => {
  const mod = clone(base);
  mod.events = mod.events.filter(e => !(e[0] === 'confirmValve' && e[1] === 'B' && e[3] === 6));
  const r = analyze(mod);
  const isolated = r.windows.find(w => w.id === 'isolated');
  assert.equal(isolated.isolation, 'unconfirmed');
  assert.equal(isolated.outcome, 'inconclusive-isolation');
  const review = r.reviews.find(v => v.line === 'utility');
  assert.equal(review.restorable, false);
  assert.equal(review.status, 'suspect');
});

test('恢复旁通后未再确认，后续窗口隔离无效，先前交还也会退回存疑', () => {
  const mod = clone(base);
  mod.events = mod.events.filter(e => !(e[0] === 'confirmValve' && e[1] === 'B' && e[3] === 12));
  const r = analyze(mod);
  const sinkWindow = r.windows.find(w => w.id === 'isolatedSink');
  assert.equal(sinkWindow.isolation, 'unconfirmed');
  assert.equal(sinkWindow.outcome, 'source-ambiguous', '持续到达仍在，但来源扩到共通支路');
  assert.deepEqual(sinkWindow.tested, ['sink', 'utility']);
  assert.equal(r.lines.sink.status, 'suspect');
  assert.equal(r.lines.utility.status, 'suspect', '排除后再现疑点应退回存疑');
  const bypass = r.handover.bypass;
  assert.equal(bypass.state, 'open', '旁通停在已恢复状态');
});

test('持续到达在隔离确认下定位到一路', () => {
  const w = report.windows.find(w => w.id === 'isolatedSink');
  assert.equal(w.outcome, 'source-confirmed');
  assert.deepEqual(w.tested, ['sink']);
  assert.equal(report.lines.sink.status, 'confirmed-source');
  const review = report.reviews.find(v => v.line === 'sink');
  assert.equal(review.restorable, false);
});

test('运维记录区分计划隔离、已确认阀位和实地完成复装', () => {
  const categories = new Set(report.opsLog.map(o => o.category));
  assert.ok(categories.has('计划隔离'));
  assert.ok(categories.has('已确认阀位'));
  assert.ok(categories.has('实地完成复装'));
  const fit = report.opsLog.find(o => o.category === '实地完成复装');
  assert.deepEqual({ line: fit.line, port: fit.port }, { line: 'utility', port: 'pU' });
});

test('panelFit 封闭检查口；完全装回后的复测须选另一处可访问的路径', () => {
  assert.equal(report.ports.pU.sealed, true);
  const trial = report.opsLog.find(o => o.category === '实际试漏');
  assert.equal(trial.port, 'pS');
  assert.deepEqual(trial.sealedOthers, ['pU'], 'pS 的实测不替代已装回的 pU 位置');
  const review = report.reviews.find(v => v.line === 'utility');
  assert.ok(review.conditions.some(c => c.includes('复测须选另一处可访问路径')));
  assert.ok(review.conditions.some(c => c.includes('备用路径 pS 仅覆盖 sink')));
});

test('可拆背板的柜段保留检查入口', () => {
  assert.equal(galleryReport.ports.pW.sealed, true);
  assert.equal(galleryReport.ports.pW.retained, true);
  const review = galleryReport.reviews.find(v => v.line === 'washer');
  assert.ok(review.conditions.some(c => c.includes('可拆背板保留检查入口')));
  const sealedTrial = galleryReport.opsLog.find(o => o.category === '实际试漏' && o.line === 'filter');
  assert.equal(sealedTrial.accessible, false, '已封闭的检查口不能再走');
});

test('恢复旁通缩小证据范围，交付条件按当前阀位重述', () => {
  const restore = report.opsLog.find(o => o.category === '恢复旁通');
  assert.deepEqual(restore.affectedCleared, ['utility']);
  const utility = report.handover.handback.find(e => e.line === 'utility');
  assert.ok(utility.conditions.some(c => c.includes('旁通 B 实闭（确认于 12）')), '旁通再确认后隔离条件仍适用');
  assert.equal(report.controls.stillClosed.consistent, true);
});

test('复核答复：具备恢复使用证据的线路与仍应打开复核的节点', () => {
  const byLine = Object.fromEntries(report.reviews.map(r => [r.line, r]));
  assert.equal(byLine.utility.restorable, true);
  assert.equal(byLine.guest.restorable, true);
  assert.equal(byLine.sink.restorable, false);
  const nodes = report.handover.openRechecks.map(r => r.node);
  assert.ok(nodes.includes('sink'), '确认漏源应打开复核');
  assert.ok(nodes.includes('pU'), '已封闭检查口应列出');
  assert.ok(nodes.includes('common'), '共通区保留多个可能来源');
  assert.ok(nodes.includes('tray'), '曾湿的外部湿区保持观察');
});

test('另一种合成柜型：换探头、可拆背板、封闭口与未试水线路', () => {
  assert.equal(galleryReport.lines.washer.status, 'cleared');
  assert.equal(galleryReport.lines.basin.status, 'confirmed-source');
  assert.equal(galleryReport.lines.filter.status, 'untested');
  const joint = galleryReport.windows.find(w => w.id === 'jointTest');
  assert.equal(joint.outcome, 'inconclusive-isolation', 'confirmValve 在窗口之后，隔离不成立');
  const reviews = Object.fromEntries(galleryReport.reviews.map(r => [r.line + '@' + r.t, r]));
  assert.equal(reviews['basin@10'].status, 'suspect', '残留下降期间不能判无漏');
  assert.equal(reviews['washer@13'].restorable, true);
  assert.equal(reviews['filter@13'].restorable, false);
  const late = galleryReport.controls.lateAlarm;
  assert.equal(late.zone, 'tray');
  assert.equal(late.duplicate, false, '不同 boot 的迟到警报是另一条记录');
  assert.equal(galleryReport.controls.alternate.accessible, true, '可拆背板让备用路径保持可及');
  const filterRecheck = galleryReport.handover.openRechecks.find(r => r.node === 'filter');
  assert.equal(filterRecheck.accessible, false);
});
