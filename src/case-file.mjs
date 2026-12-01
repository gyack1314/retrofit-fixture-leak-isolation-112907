// 案例资料的读取与结构校验。
// 案例描述一个合成柜型：线路（阀门+检查口）、可选旁通、探头安装位、
// 试水窗口与运维事件。校验失败会指出具体路径，方便修正合成输入。

import { readFile } from 'node:fs/promises';

const BASELINES = new Set(['dry', 'damp']);
const BYPASS_STATES = new Set(['open', 'closed', 'unknown']);
const VALVE_POSITIONS = new Set(['open', 'closed']);

function fail(path, message) {
  throw new Error('案例结构无效：' + path + '：' + message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function loadCase(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new Error('无法读取案例文件 ' + file + '：' + error.message, { cause: error });
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error('案例文件不是合法 JSON：' + file, { cause: error });
  }
  return validateCase(data);
}

export function validateCase(data) {
  if (!isObject(data)) fail('case', '案例应为对象');

  // —— 线路：每条线路一个阀门 id 和一个检查口 id ——
  if (!isObject(data.lines) || !Object.keys(data.lines).length) fail('lines', '至少需要一条线路');
  const valveToLine = new Map();
  const ports = new Map();
  for (const [id, def] of Object.entries(data.lines)) {
    const at = 'lines.' + id;
    if (!isObject(def)) fail(at, '线路定义应为对象');
    if (typeof def.valve !== 'string' || !def.valve) fail(at + '.valve', '需要阀门 id');
    if (typeof def.port !== 'string' || !def.port) fail(at + '.port', '需要检查口 id');
    if (valveToLine.has(def.valve)) fail(at + '.valve', '阀门 id 重复：' + def.valve);
    if (ports.has(def.port)) fail(at + '.port', '检查口 id 重复：' + def.port);
    if (def.panel !== undefined && typeof def.panel !== 'boolean') fail(at + '.panel', 'panel 应为布尔（可拆背板）');
    valveToLine.set(def.valve, id);
    ports.set(def.port, id);
  }

  // —— 旁通：一个阀门把多条线路连成共通区 ——
  let cross = null;
  if (data.cross !== undefined) {
    if (!isObject(data.cross)) fail('cross', '旁通定义应为对象');
    const { valve, joins } = data.cross;
    if (typeof valve !== 'string' || !valve) fail('cross.valve', '需要阀门 id');
    if (valveToLine.has(valve)) fail('cross.valve', '阀门 id 与线路阀门重复：' + valve);
    if (!Array.isArray(joins) || joins.length < 2) fail('cross.joins', '至少连接两条线路');
    if (new Set(joins).size !== joins.length) fail('cross.joins', '线路重复');
    for (const line of joins) if (!data.lines[line]) fail('cross.joins', '未知线路：' + line);
    cross = { valve, joins: [...joins] };
  }

  // —— 探头安装位：按 boot 区分当前托盘与上一个安装位置 ——
  if (!isObject(data.mounts) || !Object.keys(data.mounts).length) fail('mounts', '至少需要一支探头');
  for (const [probe, list] of Object.entries(data.mounts)) {
    const at = 'mounts.' + probe;
    if (!Array.isArray(list) || !list.length) fail(at, '需要安装记录数组');
    const boots = new Set();
    for (const [i, mount] of list.entries()) {
      if (!isObject(mount)) fail(at + '[' + i + ']', '安装记录应为对象');
      if (!Number.isInteger(mount.boot)) fail(at + '[' + i + '].boot', 'boot 应为整数');
      if (boots.has(mount.boot)) fail(at + '[' + i + '].boot', 'boot 重复：' + mount.boot);
      boots.add(mount.boot);
      if (typeof mount.zone !== 'string' || !mount.zone) fail(at + '[' + i + '].zone', '需要湿区 id');
    }
  }

  // —— 可选：湿区 → 可能来源线路 的显式映射（缺省按约定推导）——
  if (data.zones !== undefined) {
    if (!isObject(data.zones)) fail('zones', '湿区来源应为对象');
    for (const [zone, sources] of Object.entries(data.zones)) {
      if (!Array.isArray(sources)) fail('zones.' + zone, '来源应为线路数组');
      for (const line of sources) if (!data.lines[line]) fail('zones.' + zone, '未知线路：' + line);
    }
  }

  // —— 试水窗口 ——
  if (!Array.isArray(data.windows)) fail('windows', '需要试水窗口数组');
  const windowIds = new Set();
  for (const [i, w] of data.windows.entries()) {
    const at = 'windows[' + i + ']';
    if (!isObject(w)) fail(at, '窗口应为对象');
    if (typeof w.id !== 'string' || !w.id) fail(at + '.id', '需要窗口 id');
    if (windowIds.has(w.id)) fail(at + '.id', '窗口 id 重复：' + w.id);
    windowIds.add(w.id);
    if (!Array.isArray(w.span) || w.span.length !== 2 || !w.span.every(Number.isFinite) || !(w.span[0] < w.span[1])) {
      fail(at + '.span', '需要 [起, 止] 且 起 < 止');
    }
    if (!Array.isArray(w.open)) fail(at + '.open', '需要实际开阀数组');
    for (const valve of w.open) {
      if (!valveToLine.has(valve)) fail(at + '.open', '未知线路阀门：' + valve);
    }
    if (w.bypass !== undefined && !BYPASS_STATES.has(w.bypass)) fail(at + '.bypass', '应为 open/closed/unknown');
    if (!Array.isArray(w.probe) || w.probe.length !== 2) fail(at + '.probe', '需要 [探头, boot]');
    const [probe, boot] = w.probe;
    if (!data.mounts[probe]) fail(at + '.probe', '未知探头：' + probe);
    if (!data.mounts[probe].some(m => m.boot === boot)) fail(at + '.probe', '探头 ' + probe + ' 没有 boot ' + boot + ' 的安装记录');
    if (!BASELINES.has(w.baseline)) fail(at + '.baseline', '应为 dry/damp');
    if (!Array.isArray(w.delta) || !w.delta.length || !w.delta.every(Number.isFinite)) fail(at + '.delta', '需要数值数组');
    if (w.persistent !== undefined && typeof w.persistent !== 'boolean') fail(at + '.persistent', 'persistent 应为布尔');
  }

  // —— 运维事件 ——
  if (!Array.isArray(data.events)) fail('events', '需要事件数组');
  const ctx = { lines: data.lines, mounts: data.mounts, cross, valveToLine, ports };
  for (const [i, event] of data.events.entries()) validateEvent(event, 'events[' + i + ']', ctx);

  // —— 控制项（案例自带的核对点）——
  if (data.control !== undefined) {
    if (!isObject(data.control)) fail('control', '控制项应为对象');
    const { lateAlarm, stillClosed, alternate } = data.control;
    if (lateAlarm !== undefined) validateEvent(lateAlarm, 'control.lateAlarm', ctx, 'alarm');
    if (stillClosed !== undefined && typeof stillClosed !== 'boolean') fail('control.stillClosed', '应为布尔');
    if (alternate !== undefined && !ports.has(alternate)) fail('control.alternate', '未知检查口：' + alternate);
  }

  return data;
}

function validateEvent(event, at, ctx, expectType = null) {
  if (!Array.isArray(event) || !event.length) fail(at, '事件应为非空数组');
  const [type, ...args] = event;
  if (expectType !== null && type !== expectType) fail(at, '应为 ' + expectType + ' 事件');
  const needTime = index => {
    if (!Number.isFinite(args[index])) fail(at, '需要时间刻度（末位参数）');
  };
  switch (type) {
    case 'alarm': {
      if (args.length !== 3) fail(at, 'alarm 应为 [alarm, 探头, boot, 时刻]');
      const [probe, boot] = args;
      if (!ctx.mounts[probe]) fail(at, '未知探头：' + probe);
      if (!ctx.mounts[probe].some(m => m.boot === boot)) fail(at, '探头 ' + probe + ' 没有 boot ' + boot + ' 的安装记录');
      needTime(2);
      break;
    }
    case 'testAsk':
    case 'acceptDry':
    case 'review': {
      if (args.length !== 2) fail(at, type + ' 应为 [' + type + ', 线路, 时刻]');
      if (!ctx.lines[args[0]]) fail(at, '未知线路：' + args[0]);
      needTime(1);
      break;
    }
    case 'confirmValve': {
      if (args.length !== 3) fail(at, 'confirmValve 应为 [confirmValve, 阀门, 阀位, 时刻]');
      const [valve, position] = args;
      if (!ctx.valveToLine.has(valve) && !(ctx.cross && ctx.cross.valve === valve)) fail(at, '未知阀门：' + valve);
      if (!VALVE_POSITIONS.has(position)) fail(at, '阀位应为 open/closed');
      needTime(2);
      break;
    }
    case 'restoreBypass': {
      if (args.length !== 2) fail(at, 'restoreBypass 应为 [restoreBypass, 阀门, 时刻]');
      if (!ctx.cross || args[0] !== ctx.cross.valve) fail(at, '只能恢复已声明的旁通阀门');
      needTime(1);
      break;
    }
    case 'panelFit':
    case 'trial': {
      if (args.length !== 3) fail(at, type + ' 应为 [' + type + ', 线路, 检查口, 时刻]');
      const [line, port] = args;
      if (!ctx.lines[line]) fail(at, '未知线路：' + line);
      if (ctx.lines[line].port !== port) fail(at, '线路 ' + line + ' 的检查口为 ' + ctx.lines[line].port + '，事件给出 ' + port);
      needTime(2);
      break;
    }
    default:
      fail(at, '未知事件类型：' + String(type));
  }
}
