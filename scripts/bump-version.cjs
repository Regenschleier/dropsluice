// 版本号唯一入口。
// 规则（2026-11 定）：功能版升次版本号（1.0.x → 1.1.0），修 bug 升修订号（1.1.0 → 1.1.1）。
// versionCode 由版本号算出来（major*10000 + minor*100 + patch），保证安卓覆盖安装时单调递增。
//
//   node build/bump-version.cjs            # 只看当前版本
//   node build/bump-version.cjs feature    # 加了新功能 → 次版本 +1，修订归零
//   node build/bump-version.cjs fix        # 只修问题 → 修订 +1
//   node build/bump-version.cjs major      # 大改（不兼容）→ 主版本 +1
//   node build/bump-version.cjs 1.2.3      # 直接指定

const fs = require('node:fs');

const readCurrent = () => {
  const src = fs.readFileSync('scripts/version.mjs', 'utf8');
  const m = src.match(/'(\d+\.\d+\.\d+)'/);
  if (!m) throw new Error('scripts/version.mjs 里没有读出版本号');
  return m[1];
};

const codeOf = (v) => {
  const [a, b, c] = v.split('.').map(Number);
  if ([a, b, c].some((n) => !Number.isInteger(n) || n < 0)) throw new Error(`版本号不合法：${v}`);
  if (c > 99) throw new Error('修订号不能超过 99（versionCode 编码用两位）');
  return a * 10000 + b * 100 + c;
};

const cur = readCurrent();
const [MA, MI, PA] = cur.split('.').map(Number);
const arg = (process.argv[2] || '').trim().toLowerCase();

let next = null;
if (!arg) {
  console.log(`当前版本 ${cur}（versionCode ${codeOf(cur)}）`);
  process.exit(0);
} else if (arg === 'feature' || arg === 'feat' || arg === 'minor') {
  next = `${MA}.${MI + 1}.0`;
} else if (arg === 'fix' || arg === 'patch') {
  next = `${MA}.${MI}.${PA + 1}`;
} else if (arg === 'major') {
  next = `${MA + 1}.0.0`;
} else if (/^\d+\.\d+\.\d+$/.test(arg)) {
  next = arg;
} else {
  console.error('用法：node build/bump-version.cjs [feature|fix|major|x.y.z]');
  process.exit(2);
}

const code = codeOf(next);
if (code <= codeOf(cur)) {
  console.error(`新 versionCode ${code} 没有比当前 ${codeOf(cur)} 大，安卓会拒绝覆盖安装`);
  process.exit(3);
}

fs.writeFileSync('scripts/version.mjs', `export const VERSION = '${next}';\n`, 'utf8');

const p = 'android/app/build.gradle';
let s = fs.readFileSync(p, 'utf8');
s = s.replace(/versionCode\s+\d+/, `versionCode ${code}`);
s = s.replace(/versionName\s+"[^"]+"/, `versionName "${next}"`);
fs.writeFileSync(p, s, 'utf8');

const check = s.match(/versionCode\s+\d+[\s\S]{0,80}versionName\s+"[^"]+"/);
console.log(`版本 ${cur} → ${next}（versionCode ${codeOf(cur)} → ${code}）`);
console.log(check ? check[0].replace(/\s+/g, ' ') : 'gradle 版本行没找到，请检查');
