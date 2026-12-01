// 检漏推理引擎：把合成水路、试水窗口和运维事件折成证据与交付条件。
//
// 核心规则：
// - 湿敏片按 (探头, boot) 归到安装位，能区分当前托盘与上一个安装位置；
//   警报适用于曾看见的湿区，不随探头搬移改挂。
// - 能否定位到某一路，取决于试水时哪些阀实开、旁通是否实闭（要有
//   confirmValve 记录，且窗口内未被 restoreBypass 打断）、开始时基线是否已干。
// - 残留排出中的湿度下降不能当作线路无漏；persistent 的重复证实上升
//   才算新的持续到达。
// - testAsk 只是计划隔离，panelFit 才是实地完成复装；已封闭的检查口
//   不能再走，复测须选另一处可访问路径（可拆背板的柜段保留入口）。
// - 恢复旁通会缩小先前独立试验的证据范围，交付条件按当前阀位重述。

export function analyze(data, options = {}) {
  const name = options.name ?? 'case';
  const lineIds = Object.keys(data.lines);
  const valveToLine = new Map();
  const portToLine = new Map();
  for (const [id, def] of Object.entries(data.lines)) {
    valveToLine.set(def.valve, id);
    portToLine.set(def.port, id);
  }
  const cross = data.cross ?? null;
  const joins = cross ? [...cross.joins] : [];
  const joinsSet = new Set(joins);

  // —— 探头安装位：boot 最大的为当前位置 ——
  const currentBoot = new Map();
  for (const [probe, list] of Object.entries(data.mounts)) {
    currentBoot.set(probe, Math.max(...list.map(m => m.boot)));
  }
  const zoneOf = (probe, boot) => data.mounts[probe].find(m => m.boot === boot).zone;

  // 湿区 → 可能来源线路：显式 zones 优先，否则按约定推导。
  const zoneSources = (zone) => {
    if (data.zones && Object.hasOwn(data.zones, zone)) return [...data.zones[zone]];
    if (lineIds.includes(zone)) return [zone];
    if (zone === 'common') return joins.length ? [...joins] : [...lineIds];
    if (zone === 'tray') return [];
    return [...lineIds];
  };

  // —— 阀位时间线：只认 confirmValve / restoreBypass 记录 ——
  const valveTimeline = [];
  for (const event of data.events) {
    if (event[0] === 'confirmValve') valveTimeline.push({ valve: event[1], state: event[2], t: event[3] });
    else if (event[0] === 'restoreBypass') valveTimeline.push({ valve: event[1], state: 'open', t: event[2] });
  }
  valveTimeline.sort((a, b) => a.t - b.t);

  function valveStateAt(valve, t) {
    let state = 'unknown';
    let since = null;
    for (const rec of valveTimeline) {
      if (rec.valve === valve && rec.t <= t) {
        state = rec.state;
        since = rec.t;
      }
    }
    return { state, since };
  }

  // 窗口全程 [起, 止) 旁通是否保持实闭：开始时须已确认关闭，且窗口内无打断。
  function closedOver(valve, span) {
    const start = valveStateAt(valve, span[0]);
    if (start.state !== 'closed') return { ok: false, state: start.state, since: start.since };
    const broken = valveTimeline.find(rec => rec.valve === valve && rec.t > span[0] && rec.t < span[1] && rec.state !== 'closed');
    if (broken) return { ok: false, state: 'closed', since: start.since, brokenAt: broken.t };
    return { ok: true, since: start.since };
  }

  // —— 试水窗口判读 ——
  const windows = data.windows.map((w) => {
    const [probe, boot] = w.probe;
    const zone = zoneOf(probe, boot);
    const opened = [...new Set(w.open.map(v => valveToLine.get(v)))];
    const touchesJoins = opened.some(line => joinsSet.has(line));
    const bypass = w.bypass ?? 'closed'; // 默认不跨合成旁通
    const tested = new Set(opened);
    let scope = 'opened';
    let isolation = 'inherent';
    let isolationDetail = null;
    if (cross && touchesJoins) {
      if (bypass === 'closed') {
        const check = closedOver(cross.valve, w.span);
        isolation = check.ok ? 'confirmed' : 'unconfirmed';
        isolationDetail = check;
        if (!check.ok) {
          // 隔离未确认：来源集合保守扩到共通支路
          for (const line of joins) tested.add(line);
          scope = 'unresolved-bypass';
        }
      } else {
        isolation = 'not-isolated';
        for (const line of joins) tested.add(line);
        scope = bypass === 'unknown' ? 'unresolved-bypass' : 'shared-bypass';
      }
    }
    const net = w.delta.reduce((sum, d) => sum + d, 0);
    const rising = net > 0;
    const falling = net < 0;
    const testedList = lineIds.filter(line => tested.has(line));
    const isolatedOk = isolation === 'confirmed' || isolation === 'inherent';
    let outcome;
    if (!testedList.length) outcome = 'observe';
    else if (rising) {
      if (w.persistent && isolatedOk && testedList.length === 1) outcome = 'source-confirmed';
      else if (w.persistent) outcome = 'source-ambiguous';
      else outcome = 'moisture-observed';
    } else if (falling && w.baseline === 'damp') outcome = 'residual-draining';
    else if (!isolatedOk) outcome = 'inconclusive-isolation';
    else if (w.baseline === 'dry') outcome = 'clear';
    else outcome = 'inconclusive';
    return {
      id: w.id,
      span: [...w.span],
      probe,
      boot,
      zone,
      currentMount: boot === currentBoot.get(probe),
      opened,
      tested: testedList,
      scope,
      isolation,
      isolationDetail,
      baseline: w.baseline,
      net,
      persistent: !!w.persistent,
      outcome,
    };
  });

  // —— 每条线路的证据链 ——
  const evidence = new Map(lineIds.map(line => [line, []]));
  for (const w of windows) {
    for (const line of w.tested) {
      const push = (type, extra = {}) => evidence.get(line).push({ type, window: w.id, span: w.span, end: w.span[1], ...extra });
      if (w.outcome === 'clear') push('cleared', { isolation: w.isolation });
      else if (w.outcome === 'source-confirmed') push('source');
      else if (w.outcome === 'source-ambiguous') push('suspect', { reason: 'ambiguous-source', set: [...w.tested] });
      else if (w.outcome === 'moisture-observed') push('suspect', { reason: 'rise-not-persistent' });
      else if (w.outcome === 'residual-draining') push('inconclusive', { reason: 'residual-draining' });
      else if (w.outcome === 'inconclusive-isolation') push('inconclusive', { reason: 'isolation-unconfirmed' });
      else if (w.outcome === 'inconclusive') push('inconclusive', { reason: 'baseline-not-dry' });
    }
  }
  for (const list of evidence.values()) list.sort((a, b) => a.end - b.end);

  // 线路在某时刻的状态：最近的决定性证据为准；其后再出现疑点则退回存疑。
  function lineStatusAt(line, t) {
    const ev = evidence.get(line).filter(e => e.end <= t);
    const decisive = ev.filter(e => e.type === 'cleared' || e.type === 'source');
    const last = decisive[decisive.length - 1];
    if (last && last.type === 'source') return { status: 'confirmed-source', basis: last, evidence: ev };
    if (last) {
      const doubt = ev.filter(e => e.end > last.end && e.type === 'suspect');
      if (doubt.length) return { status: 'suspect', basis: doubt[doubt.length - 1], evidence: ev, afterCleared: last };
      return { status: 'cleared', basis: last, evidence: ev };
    }
    if (ev.length) return { status: 'suspect', basis: ev[ev.length - 1], evidence: ev };
    return { status: 'untested', basis: null, evidence: ev };
  }

  // —— 检查口状态：panelFit 为实地封闭；可拆背板的柜段保留入口 ——
  const ports = new Map();
  for (const [id, def] of Object.entries(data.lines)) {
    ports.set(def.port, { port: def.port, line: id, retained: !!def.panel, sealed: false, sealedAt: null });
  }
  const portAccessible = port => !port.sealed || port.retained;

  // —— 湿区台账 ——
  const zones = new Map();
  const ensureZone = (zone) => {
    if (!zones.has(zone)) zones.set(zone, { zone, alarms: 0, wetWindows: [], sources: zoneSources(zone) });
    return zones.get(zone);
  };
  for (const list of Object.values(data.mounts)) for (const mount of list) ensureZone(mount.zone);
  for (const w of windows) {
    if (w.baseline === 'damp' || w.net > 0) {
      ensureZone(w.zone).wetWindows.push({ window: w.id, span: w.span, outcome: w.outcome, net: w.net });
    }
  }

  const opsLog = [];
  const reviews = [];
  const alarms = [];
  const acceptances = [];
  const seenAlarms = new Set();

  function recordAlarm(probe, boot, t, origin) {
    const zone = zoneOf(probe, boot);
    const key = probe + '#' + boot + '#' + t;
    const duplicate = seenAlarms.has(key);
    seenAlarms.add(key);
    const rec = { probe, boot, t, zone, currentMount: boot === currentBoot.get(probe), duplicate, origin };
    alarms.push(rec);
    if (!duplicate) ensureZone(zone).alarms += 1;
    return rec;
  }

  // 当前仍适用的交付条件（随阀位与复装状态重述）
  function conditionsFor(line, t) {
    const conditions = [];
    const def = data.lines[line];
    const port = ports.get(def.port);
    const st = lineStatusAt(line, t);
    if (st.status === 'cleared' && cross && joinsSet.has(line)) {
      const bypass = valveStateAt(cross.valve, t);
      if (bypass.state === 'closed') {
        conditions.push('旁通 ' + cross.valve + ' 实闭（确认于 ' + bypass.since + '），窗口 ' + lastWindow(st) + ' 的隔离条件当前仍适用');
      } else if (bypass.state === 'open') {
        conditions.push('旁通 ' + cross.valve + ' 已于 ' + bypass.since + ' 恢复，独立试验证据范围缩至窗口 ' + lastWindow(st) + ' 当时；共通区读数不再单独归因于本线');
      } else {
        conditions.push('旁通 ' + cross.valve + ' 阀位未知，交付仅限窗口 ' + lastWindow(st) + ' 当时证据');
      }
    }
    if (st.status === 'confirmed-source') conditions.push('窗口 ' + lastWindow(st) + ' 证实持续到达，需修复后复测');
    if (port.sealed && !port.retained) {
      conditions.push('检查口 ' + port.port + ' 已于 ' + port.sealedAt + ' 实地装回封闭；复测须选另一处可访问路径');
      const alternate = data.control?.alternate;
      if (alternate) {
        const altLine = portToLine.get(alternate);
        conditions.push(altLine === line ? '备用路径 ' + alternate + ' 可覆盖本线' : '备用路径 ' + alternate + ' 仅覆盖 ' + altLine + '，不能替代本线已装回的位置');
      }
    } else if (port.sealed && port.retained) {
      conditions.push('可拆背板保留检查入口 ' + port.port);
    }
    return conditions;
  }

  function lastWindow(st) {
    return st.basis ? st.basis.window : '（无）';
  }

  // —— 运维事件按时刻折叠（同时刻保持记录顺序）——
  const sorted = data.events.map((event, index) => ({ event, index })).sort((a, b) => {
    const dt = a.event[a.event.length - 1] - b.event[b.event.length - 1];
    return dt || a.index - b.index;
  });

  for (const { event } of sorted) {
    const type = event[0];
    if (type === 'alarm') {
      const rec = recordAlarm(event[1], event[2], event[3], 'event');
      opsLog.push({ category: '警报', t: rec.t, probe: rec.probe, boot: rec.boot, zone: rec.zone, currentMount: rec.currentMount });
    } else if (type === 'testAsk') {
      const [, line, t] = event;
      const w = windows.find(w => w.span[0] <= t && t < w.span[1] && w.tested.includes(line));
      opsLog.push({
        category: '计划隔离',
        t,
        line,
        window: w ? w.id : null,
        outcome: w ? w.outcome : null,
        formedEvidence: !!w && w.outcome === 'clear' && w.tested.length === 1 && w.tested[0] === line,
      });
    } else if (type === 'confirmValve') {
      opsLog.push({ category: '已确认阀位', t: event[3], valve: event[1], position: event[2] });
    } else if (type === 'acceptDry') {
      const [, line, t] = event;
      const justified = lineStatusAt(line, t).status === 'cleared';
      acceptances.push({ line, t, justified });
      opsLog.push({ category: '交还干区', t, line, justified });
    } else if (type === 'panelFit') {
      const [, line, port, t] = event;
      const p = ports.get(port);
      p.sealed = true;
      p.sealedAt = t;
      opsLog.push({ category: '实地完成复装', t, line, port, retained: p.retained });
    } else if (type === 'restoreBypass') {
      const [, valve, t] = event;
      const affectedCleared = joins.filter(line => lineStatusAt(line, t).status === 'cleared');
      opsLog.push({ category: '恢复旁通', t, valve, affectedCleared });
    } else if (type === 'trial') {
      const [, line, port, t] = event;
      const p = ports.get(port);
      const accessible = portAccessible(p);
      const w = windows.find(w => w.span[0] === t && w.tested.includes(line));
      const sealedOthers = [...ports.values()].filter(o => o.line !== line && o.sealed && !o.retained);
      opsLog.push({
        category: '实际试漏',
        t,
        line,
        port,
        accessible,
        window: w ? w.id : null,
        covers: w ? [...w.tested] : [line],
        sealedOthers: sealedOthers.map(o => o.port),
      });
    } else if (type === 'review') {
      const [, line, t] = event;
      const st = lineStatusAt(line, t);
      reviews.push({ t, line, status: st.status, restorable: st.status === 'cleared', basis: st.basis, conditions: conditionsFor(line, t) });
      opsLog.push({ category: '复核', t, line, status: st.status });
    }
  }

  // —— 控制项核对 ——
  const controls = {};
  const control = data.control ?? {};
  if (control.lateAlarm) {
    const [, probe, boot, t] = control.lateAlarm;
    controls.lateAlarm = recordAlarm(probe, boot, t, 'lateAlarm');
  }
  if (control.stillClosed !== undefined && cross) {
    const end = valveStateAt(cross.valve, Infinity);
    controls.stillClosed = {
      declared: control.stillClosed,
      actualClosed: end.state === 'closed',
      since: end.since,
      consistent: control.stillClosed === (end.state === 'closed'),
    };
  }
  if (control.alternate) {
    const p = ports.get(control.alternate);
    controls.alternate = { port: control.alternate, line: p.line, accessible: portAccessible(p), sealed: p.sealed, retained: p.retained };
  }

  // —— 交付：可交还 / 暂缓 / 仍应打开复核的节点 ——
  const handback = [];
  const hold = [];
  for (const line of lineIds) {
    const st = lineStatusAt(line, Infinity);
    const entry = {
      line,
      status: st.status,
      basis: st.basis,
      conditions: conditionsFor(line, Infinity),
      accepted: acceptances.some(a => a.line === line && a.justified),
    };
    (st.status === 'cleared' ? handback : hold).push(entry);
  }

  const openRechecks = [];
  for (const entry of hold) {
    const port = ports.get(data.lines[entry.line].port);
    if (entry.status === 'confirmed-source') {
      openRechecks.push({ node: entry.line, kind: 'confirmed-source', window: entry.basis.window, accessible: portAccessible(port) });
    } else if (entry.status === 'suspect') {
      openRechecks.push({ node: entry.line, kind: 'suspect', window: entry.basis.window, reason: entry.basis.reason ?? entry.basis.type, accessible: portAccessible(port) });
    } else {
      openRechecks.push({ node: entry.line, kind: 'untested', accessible: portAccessible(port) });
    }
  }
  for (const z of zones.values()) {
    const wet = z.alarms > 0 || z.wetWindows.length > 0;
    if (!wet) continue;
    if (!z.sources.length) {
      openRechecks.push({ node: z.zone, kind: 'zone-external' });
    } else if (z.sources.length > 1) {
      // 共通湿区：保留多个可能来源；单一来源的湿区由线路节点本身覆盖
      const attribution = z.sources.map(line => ({ line, status: lineStatusAt(line, Infinity).status }));
      if (attribution.some(a => a.status !== 'cleared')) {
        openRechecks.push({ node: z.zone, kind: 'zone-shared', attribution });
      }
    }
  }
  for (const p of ports.values()) {
    if (p.sealed && !p.retained) {
      const alternate = data.control?.alternate;
      if (!(alternate && portToLine.get(alternate) === p.line)) {
        openRechecks.push({ node: p.port, kind: 'sealed-port', line: p.line });
      }
    }
  }

  const zoneReport = {};
  for (const z of zones.values()) {
    zoneReport[z.zone] = {
      ...z,
      attribution: z.sources.map(line => ({ line, status: lineStatusAt(line, Infinity).status })),
    };
  }

  const lines = {};
  for (const line of lineIds) {
    lines[line] = {
      valve: data.lines[line].valve,
      port: data.lines[line].port,
      panel: !!data.lines[line].panel,
      status: lineStatusAt(line, Infinity).status,
      evidence: evidence.get(line),
    };
  }

  return {
    name,
    lines,
    windows,
    zones: zoneReport,
    opsLog,
    reviews,
    acceptances,
    alarms,
    ports: Object.fromEntries([...ports.values()].map(p => [p.port, p])),
    controls,
    handover: {
      handback,
      hold,
      openRechecks,
      bypass: cross ? { valve: cross.valve, joins, ...valveStateAt(cross.valve, Infinity) } : null,
    },
  };
}
