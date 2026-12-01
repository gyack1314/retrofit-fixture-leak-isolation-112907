// 把分析结果排成终端可读的中文报告。

const STATUS_LABELS = {
  'cleared': '已排除（可交还）',
  'confirmed-source': '确认漏源',
  'suspect': '存疑',
  'untested': '未试水',
};

const OUTCOME_LABELS = {
  'observe': '仅观察（未开阀试水）',
  'clear': '通过：独立干区证据',
  'source-confirmed': '确认持续到达',
  'source-ambiguous': '有持续到达，来源未定',
  'moisture-observed': '湿度上升（非持续证实，存疑）',
  'residual-draining': '残留排出中（不能据此判线路无漏）',
  'inconclusive-isolation': '隔离未确认，不能定论',
  'inconclusive': '不能定论',
};

const ISOLATION_LABELS = {
  'inherent': '本线不经旁通',
  'confirmed': '旁通实闭已确认',
  'unconfirmed': '旁通阀位未确认',
  'not-isolated': '未隔离（旁通跨接）',
};

const SCOPE_LABELS = {
  'opened': '按实开阀门',
  'unresolved-bypass': '旁通未定，扩到共通支路',
  'shared-bypass': '旁通跨接共通',
};

const REASON_LABELS = {
  'ambiguous-source': '来源集合未定',
  'rise-not-persistent': '上升未经持续证实',
  'residual-draining': '残留排出中',
  'isolation-unconfirmed': '隔离未确认',
  'baseline-not-dry': '基线未干',
};

export function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

function spanText(span) {
  return '[' + span[0] + ',' + span[1] + ')';
}

function sign(net) {
  return (net > 0 ? '+' : '') + net;
}

export function formatReport(report) {
  const out = [];
  out.push('案例：' + report.name);
  out.push('');

  // —— 线路结论 ——
  out.push('■ 线路结论');
  for (const [line, info] of Object.entries(report.lines)) {
    const panel = info.panel ? '，可拆背板' : '';
    out.push('  ' + line + '（阀 ' + info.valve + ' / 检查口 ' + info.port + panel + '）：' + statusLabel(info.status));
    for (const ev of info.evidence) {
      const detail = ev.type === 'cleared' ? '独立干区证据（' + ISOLATION_LABELS[ev.isolation] + '）'
        : ev.type === 'source' ? '确认持续到达'
        : (REASON_LABELS[ev.reason] ?? ev.type);
      out.push('    · 窗口 ' + ev.window + ' ' + spanText(ev.span) + '：' + detail);
    }
  }
  out.push('');

  // —— 试水窗口判读 ——
  out.push('■ 试水窗口判读');
  for (const w of report.windows) {
    const mount = w.currentMount ? '当前安装位置' : '上一安装位置';
    const parts = [
      w.id + ' ' + spanText(w.span),
      OUTCOME_LABELS[w.outcome],
      '探头 ' + w.probe + ' 安装位 boot ' + w.boot + ' → 湿区 ' + w.zone + '（' + mount + '）',
      '基线 ' + w.baseline + '，净变化 ' + sign(w.net) + (w.persistent ? '，持续证实' : ''),
    ];
    if (w.opened.length) parts.push('实开阀 ' + w.opened.map(line => report.lines[line].valve).join('、'));
    if (w.tested.length) parts.push('覆盖 ' + w.tested.join('、') + '（' + SCOPE_LABELS[w.scope] + '，' + ISOLATION_LABELS[w.isolation] + '）');
    out.push('  ' + parts.join('｜'));
  }
  out.push('');

  // —— 湿区与探头 ——
  out.push('■ 湿区与探头');
  for (const zone of Object.values(report.zones)) {
    const bits = [];
    bits.push(zone.alarms ? '警报 ' + zone.alarms + ' 次' : '无警报');
    if (zone.wetWindows.length) {
      bits.push('湿迹窗口 ' + zone.wetWindows.map(w => w.window + '（' + sign(w.net) + '）').join('、'));
    } else {
      bits.push('未见湿迹');
    }
    if (zone.sources.length) {
      bits.push('可能来源：' + zone.attribution.map(a => a.line + '=' + statusLabel(a.status)).join('、'));
    } else {
      bits.push('无线路来源（外部/残留）');
    }
    out.push('  ' + zone.zone + '：' + bits.join('；'));
  }
  for (const alarm of report.alarms) {
    const where = alarm.currentMount ? '当前安装位置' : '上一安装位置';
    const dup = alarm.duplicate ? '；与已记录警报同源，不重复计湿区' : '';
    const late = alarm.origin === 'lateAlarm' ? '（迟到警报）' : '';
    out.push('  警报' + late + ' ' + alarm.probe + '#boot' + alarm.boot + '@' + alarm.t + ' → 湿区 ' + alarm.zone + '（' + where + '）' + dup);
  }
  out.push('');

  // —— 运维记录 ——
  out.push('■ 运维记录（计划隔离 / 已确认阀位 / 实地完成复装 分列）');
  for (const entry of report.opsLog) {
    out.push('  [' + entry.t + '] ' + describeOp(entry, report));
  }
  out.push('');

  // —— 复核答复 ——
  out.push('■ 复核答复');
  for (const review of report.reviews) {
    const verdict = review.restorable
      ? '具备恢复使用证据（窗口 ' + (review.basis ? review.basis.window : '—') + '）'
      : '不具备恢复使用证据（' + statusLabel(review.status) + (review.basis ? '，窗口 ' + review.basis.window : '') + '）';
    out.push('  [' + review.t + '] ' + review.line + '：' + verdict);
    for (const condition of review.conditions) out.push('      条件：' + condition);
  }
  out.push('');

  // —— 交付条件 ——
  out.push('■ 交付条件（当前仍适用）');
  const bypass = report.handover.bypass;
  if (bypass) {
    const state = bypass.state === 'closed' ? '实闭（确认于 ' + bypass.since + '）'
      : bypass.state === 'open' ? '已恢复（于 ' + bypass.since + '）'
      : '阀位未知';
    out.push('  旁通 ' + bypass.valve + '（连接 ' + bypass.joins.join('、') + '）当前：' + state);
  }
  out.push('  可交还：' + (report.handover.handback.length ? report.handover.handback.map(e => e.line).join('、') : '（无）'));
  for (const entry of report.handover.handback) {
    out.push('  · ' + entry.line + '：' + (entry.accepted ? '已记录交还' : '未见交还记录') + '；依据窗口 ' + (entry.basis ? entry.basis.window : '—'));
    for (const condition of entry.conditions) out.push('      ' + condition);
  }
  out.push('  暂缓：' + (report.handover.hold.length ? report.handover.hold.map(e => e.line + '（' + statusLabel(e.status) + '）').join('、') : '（无）'));
  out.push('');

  // —— 仍应打开复核的节点 ——
  out.push('■ 仍应打开复核的节点');
  if (!report.handover.openRechecks.length) {
    out.push('  （无）');
  }
  for (const item of report.handover.openRechecks) {
    out.push('  · ' + describeRecheck(item, report));
  }

  // —— 控制项核对 ——
  const controls = report.controls;
  if (Object.keys(controls).length) {
    out.push('');
    out.push('■ 控制项核对');
    if (controls.lateAlarm) {
      const a = controls.lateAlarm;
      out.push('  lateAlarm：' + a.probe + '#boot' + a.boot + '@' + a.t + ' → 归 ' + a.zone + '（' + (a.currentMount ? '当前安装位置' : '上一安装位置') + (a.duplicate ? '；与已记录警报同源' : '') + '）');
    }
    if (controls.stillClosed) {
      const s = controls.stillClosed;
      out.push('  stillClosed：声明 ' + s.declared + '，核对 ' + (s.consistent ? '一致' : '不一致') + '（旁通自 ' + s.since + ' ' + (s.actualClosed ? '实闭' : '未闭') + '）');
    }
    if (controls.alternate) {
      const a = controls.alternate;
      out.push('  alternate：' + a.port + ' → 覆盖 ' + a.line + '，' + (a.accessible ? '当前可及' : '当前不可及') + (a.retained ? '（可拆背板保留入口）' : a.sealed ? '（已封闭）' : ''));
    }
  }

  return out.join('\n');
}

function describeOp(entry, report) {
  switch (entry.category) {
    case '警报':
      return '警报 ' + entry.probe + '#boot' + entry.boot + ' → 湿区 ' + entry.zone + (entry.currentMount ? '（当前安装位置）' : '（上一安装位置）');
    case '计划隔离': {
      const note = entry.window
        ? '对应窗口 ' + entry.window + '（结论：' + OUTCOME_LABELS[entry.outcome] + '）' + (entry.formedEvidence ? '，形成独立证据' : '，未形成独立证据')
        : '未见对应试水窗口，未形成证据';
      return '计划隔离 testAsk ' + entry.line + ' → ' + note + '（testAsk 不代表实际检漏）';
    }
    case '已确认阀位':
      return '已确认阀位 ' + entry.valve + ' = ' + entry.position;
    case '交还干区':
      return '交还干区 ' + entry.line + (entry.justified ? '（有据）' : '（无据：当时不具备独立干区证据）');
    case '实地完成复装':
      return '实地完成复装 ' + entry.line + ' 检查口 ' + entry.port + (entry.retained ? '（可拆背板，检查入口保留）' : '（检查口封闭）');
    case '恢复旁通':
      return '恢复旁通 ' + entry.valve + (entry.affectedCleared.length ? ' → 先前独立证据范围缩小：' + entry.affectedCleared.join('、') : '');
    case '实际试漏': {
      if (!entry.accessible) return '实际试漏 ' + entry.line + ' 经 ' + entry.port + ' → 检查口已封闭，复测须选另一处可访问路径';
      const covered = '覆盖 ' + entry.covers.join('、') + (entry.window ? '（窗口 ' + entry.window + '）' : '（无对应窗口记录）');
      const others = entry.sealedOthers.length ? '；已装回的 ' + entry.sealedOthers.join('、') + ' 不在本次证据范围' : '';
      return '实际试漏 ' + entry.line + ' 经 ' + entry.port + ' → ' + covered + others;
    }
    case '复核':
      return '复核 ' + entry.line + ' → ' + statusLabel(entry.status);
    default:
      return entry.category + ' ' + JSON.stringify(entry);
  }
}

function describeRecheck(item, report) {
  switch (item.kind) {
    case 'confirmed-source':
      return item.node + '：确认持续到达（窗口 ' + item.window + '），修复后需复测（路径 ' + report.lines[item.node].port + (item.accessible ? ' 可及' : ' 不可及') + '）';
    case 'suspect':
      return item.node + '：存疑（窗口 ' + item.window + '，' + (REASON_LABELS[item.reason] ?? item.reason) + '），应保持打开复核';
    case 'untested':
      return item.node + '：尚未形成试水证据' + (item.accessible ? '' : '，且检查口已封闭，须重新开口或另选可访问路径');
    case 'zone-external':
      return item.node + '：曾湿，无线路来源（外部/残留），保持观察';
    case 'zone-shared':
      return item.node + '：共通湿区保留多个可能来源：' + item.attribution.map(a => a.line + '（' + statusLabel(a.status) + '）').join('、');
    case 'sealed-port':
      return item.node + '：检查口已封闭；如需复测 ' + item.line + ' 须重新开口或另选可访问路径';
    default:
      return item.node;
  }
}
