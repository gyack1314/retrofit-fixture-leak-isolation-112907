# 家具检漏台的分路试水与隔离复装

介质只用抽象水路刻度，无真实设备操作。项目读取合成水路和设备事件，
给出每条线路的检漏结论、当前仍适用的交付条件，以及仍应打开复核的节点。

## 语义规则

- baseline 前值和 dry/damp 表示湿敏量区间；delta 是采样区间内的刻度变化，
  persistent 表示采样区间内重复证实的增加（新的持续到达）。
- 试水 window 记录实际开阀范围，默认不跨合成旁通；旁通实闭要有
  confirmValve 记录、且窗口内未被 restoreBypass 打断，隔离才算确认。
- 湿敏片按 (探头, boot) 归到安装位：probeMount 只按所记的采集时刻，
  能区分探头在当前托盘还是上一个安装位置；警报适用于曾看见的湿区。
- 残留排出中的湿度下降不能当作线路无漏；基线未干的窗口不能交还干区。
- testAsk 只是计划隔离，不代表实际检漏；panelFit 才是实地完成复装。
  可拆背板（panel: true）的柜段保留检查入口；已封闭的检查口不能再走，
  完全装回后的复测必须选另一处可访问的路径。
- pS 可以独立测试水槽一路，不替代已装回的 pU 位置；恢复旁通会缩小
  先前独立试验的证据范围，交付条件按当前阀位重述。

## 本地运行

使用 Node.js 22 和 npm 安装锁定环境、检查资料并运行测试。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node inspect-inputs.mjs
npm test
```

运行检漏分析（缺省为内置 `inputs/case.json`）：

```sh
node run-case.mjs                 # 文本报告
node run-case.mjs --json          # 机读报告
node run-case.mjs cases/          # 目录模式：分析其中全部 .json 柜型
```

`cases/gallery.json` 是另一种合成柜型：可拆背板柜段、三次换探头、
显式湿区映射、已封闭检查口上的无效复测，用来验证规则不依赖特定柜型。

## 资料格式

案例为一个 JSON 对象：

- `lines`：线路 → `{ valve, port, panel? }`，阀门与检查口 id 各自唯一。
- `cross`（可选）：`{ valve, joins: [线路...] }`，旁通连接的共通支路。
- `zones`（可选）：湿区 → 可能来源线路；缺省按约定推导（与线路同名的
  湿区归该线路，`common` 归旁通连接的线路，`tray` 视为外部/残留）。
- `mounts`：探头 → `[{ boot, zone }]`，boot 最大的为当前安装位置。
- `windows`：试水窗口 `{ id, span, open, bypass?, probe, baseline, delta,
  persistent? }`。
- `events`：按时刻记录的运维事件：`alarm / testAsk / confirmValve /
  acceptDry / panelFit / restoreBypass / trial / review`。
- `control`（可选）：`lateAlarm`（迟到警报归位核对）、`stillClosed`
  （旁通末态核对）、`alternate`（装回后可访问的备用路径）。

资料入口 `inspect-inputs.mjs` 只检查文件和 JSON 外层格式，可传入另一个
资料目录；输出包含相对文件名及字节数，错误会附上文件名。结构校验由
`src/case-file.mjs` 在分析前完成，错误会指出具体路径。

## 报告内容

- 线路结论：每路的证据链（独立干区证据 / 确认持续到达 / 存疑原因）。
- 试水窗口判读：实开阀范围、旁通隔离是否确认、基线与净变化、结论。
- 湿区与探头：警报按 boot 归位，共通区保留多个可能来源。
- 运维记录：计划隔离、已确认阀位、实地完成复装分列。
- 复核答复：每条线路是否具备恢复使用的证据及条件。
- 交付条件与仍应打开复核的节点。
