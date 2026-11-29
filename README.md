# 家具检漏台的分路试水与隔离复装

介质只用抽象水路刻度，无真实设备操作。baseline 前值和 dry/damp 表示湿敏量区间。试水 window 记录实际开阀范围，默认不跨合成旁通。panelFit 是实际封闭检查口，testAsk 不代表实际检漏。probeMount 只按所记的采集时刻。 persistent 表示采样区间内重复证实的增加。pS 可以独立测试水槽一路，不替代已装回的 pU 位置。

资料目录 inputs 包含 case.json。资料入口只检查文件和 JSON 外层格式。

## 本地运行

使用 Node.js 22 和 npm 安装锁定环境、检查资料并运行测试。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node inspect-inputs.mjs
npm test
```

可向检查入口传入另一个资料目录。输出包含相对文件名及字节数，错误会附上文件名。
