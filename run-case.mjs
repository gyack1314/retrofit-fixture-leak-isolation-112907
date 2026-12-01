// 本地检漏与处置报告的命令行入口。
// 用法：node run-case.mjs [--json] [案例文件或目录]
// 缺省运行内置 inputs/case.json；传目录则按文件名顺序分析其中全部 .json 案例。

import { readdir, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadCase } from './src/case-file.mjs';
import { analyze } from './src/engine.mjs';
import { formatReport } from './src/report.mjs';

const bundled = fileURLToPath(new URL('./inputs/case.json', import.meta.url));

export async function runCase(path = bundled, { json = false } = {}) {
  const files = await targets(path);
  const reports = [];
  for (const file of files) {
    const data = await loadCase(file);
    reports.push(analyze(data, { name: file }));
  }
  if (json) return JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2);
  return reports.map(formatReport).join('\n\n');
}

async function targets(path) {
  const st = await stat(path).catch(() => {
    throw new Error('找不到案例路径：' + path);
  });
  if (st.isDirectory()) {
    const names = (await readdir(path)).filter(name => name.endsWith('.json')).sort();
    if (!names.length) throw new Error('目录内没有 JSON 案例：' + path);
    return names.map(name => join(path, name));
  }
  return [path];
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const json = args.includes('--json');
    const rest = args.filter(arg => arg !== '--json');
    if (rest.length > 1) throw new Error('用法：node ' + basename(process.argv[1]) + ' [--json] [案例文件或目录]');
    const output = await runCase(rest[0], { json });
    console.log(output);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
