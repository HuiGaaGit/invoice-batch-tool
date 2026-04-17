# 发票批量整理工具

这个工具围绕你指定的 `pdf-text-extractor` 技能来做 PDF 文本提取，并补上了图片二维码/OCR、查重标记、双路线验真、批量重命名和汇总文档输出。

现在同时提供 CLI 和 Electron 桌面 GUI。

## 能力边界

- PDF：优先调用已安装的 `pdf-text-extractor` 技能，失败时回退到本地 `pdfjs-dist`。
- 图片：优先识别二维码，同时支持 `tesseract.js` OCR。
- 查重：按 `发票代码 + 发票号码 + 开票日期 + 验真金额` 分组，并在文件名和汇总中打标。
- 验真路线 1：国家税务总局全国增值税发票查验平台。验证码必须人工输入，但你输入验证码并点击“查验”后，工具会自动等待结果并继续下一张。
- 验真路线 2：自有税务系统适配器。只要你自己有权限系统并提供本地适配器脚本，就可以接成自动验真，不把某一家系统写死。
- 重命名：默认复制到 `output/renamed/` 后再改名，不破坏原文件；如需原地改名，可改成 `move`。

## 快速开始

### 启动桌面 GUI

```powershell
npm run app
```

GUI 支持：

- 选择输入目录、输出目录和已有 `summary.json`
- 选择验真路线：税局公网查验平台 / 自有税务系统适配器
- 为私有系统选择本地适配器脚本
- 为私有系统填写网页配置：系统地址、登录页、查验页、账号、密码、已登录状态文件、额外 JSON 参数
- 重命名模板支持“默认模板 / 自定义模板”切换
- 自定义模板支持点击中文字段按钮插入占位符，不用手打 `{项目名称}`、`{发票号码}`
- 一键扫描
- 扫描后立即进入验真
- 只对已有汇总重新执行验真
- 可直接从 GUI 打开发票 Excel 汇总
- 表格查看识别结果、重复标记、验真状态、日志和文本预览

### CLI

1. 复制配置模板：

```powershell
Copy-Item .\invoice-tool.config.example.json .\invoice-tool.config.json
```

2. 扫描并生成整理结果：

```powershell
npm run scan -- --input "D:\你的发票目录" --output ".\output"
```

3. 扫描后立即走税局公网验真：

```powershell
npm run run -- --input "D:\你的发票目录" --output ".\output" --verify true --verify-route official-public
```

4. 扫描后立即走自有税务系统适配器：

```powershell
npm run run -- --input "D:\你的发票目录" --output ".\output" --verify true --verify-route private-system --adapter-path ".\adapters\private-tax-verifier.js"
```

5. 如果你已经有 `summary.json`，也可以按指定路线重新验真：

```powershell
npm run verify -- --summary ".\output\summary.json" --output ".\output" --verify-route private-system --adapter-path ".\adapters\private-tax-verifier.js"
```

## 配置文件

```json
{
  "rename": {
    "enabled": true,
    "mode": "copy",
    "template": "{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}"
  },
  "verification": {
    "enabled": false,
    "route": "official-public",
    "browser": "msedge",
    "headless": false,
    "timeoutMs": 600000,
    "privateSystem": {
      "adapterPath": "./adapters/private-tax-verifier.example.js",
      "systemName": "示例税务系统",
      "baseUrl": "https://tax.example.com",
      "loginUrl": "https://tax.example.com/login",
      "verifyUrl": "https://tax.example.com/invoice/verify",
      "username": "",
      "password": "",
      "storageStatePath": "",
      "extraConfig": {
        "tenantId": "",
        "selectors": {}
      }
    }
  }
}
```

`verification.route` 可选值：

- `official-public`
- `private-system`

## 私有系统适配器接口

项目自带一个模板文件：

- `adapters/private-tax-verifier.example.js`

适配器需要导出：

```js
async function verifyRecord({ record, index, total, options, emit }) {
  return {
    status: '查验一致',
    rawText: '原始返回文本',
    checkedAt: new Date().toISOString(),
    evidencePath: '截图或回执路径',
    extra: {
      customField: '任何你想带回汇总的数据'
    }
  };
}

module.exports = { verifyRecord };
```

参数说明：

- `record`：当前发票识别结果
- `index` / `total`：当前进度
- `options`：来自 `verification.privateSystem`
- `emit(payload)`：可向 GUI/CLI 发日志或自定义事件

如果你的自有税务系统是网页操作，GUI 中填写的这些值都会原样进入 `options`：

- `systemName`
- `baseUrl`
- `loginUrl`
- `verifyUrl`
- `username`
- `password`
- `storageStatePath`
- `extraConfig`

返回值会自动回写到汇总结果里，其中 `extra` 会直接合并到当前记录。

## 自定义重命名

GUI 中现在可以直接切换：

- `默认模板`：`{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}`
- `自定义模板`：按你的字段顺序手工修改，也可以直接点击中文字段按钮插入

重命名模板默认顺序是“日期 -> 项目名称 -> 金额 -> 销售方 -> 发票号码”，也就是：

```text
{开票日期}_{项目名称}_{发票总价}_{销售方}_{发票号码}
```

`NA` 通常表示当前模板引用的字段没有识别出来。默认模板现在已经改成使用 `发票总价`，也就是识别出的 `价税合计`，避免像“不含税金额缺失但总价已识别”这种票据在命名里出现 `NA`。

模板同时兼容中文占位符和旧版英文占位符。推荐直接使用中文写法。

多项目发票会优先识别项目大类，并把 `项目名称` 优化成适合命名和汇总的项目摘要。例如多行商品同时出现时，会输出类似 `焙烤食品等3项`，同时保留 `项目大类`、`项目摘要` 供你在模板里单独选用。

可用字段包括：

- `开票日期`
- `项目摘要`
- `项目大类`
- `项目明细摘要`
- `项目数`
- `销售方`
- `购买方`
- `项目名称`
- `发票代码`
- `发票号码`
- `发票总价`
- `不含税金额`
- `税额`
- `价税合计`
- `查重标记`
- `验真状态`
- `原文件名`

如果模板里没有显式写 `{查重标记}`，工具也会在重复文件名末尾自动追加类似 `重复1-2` 的标记。

## 输出文件

- `output/summary.json`：完整结构化结果
- `output/summary.csv`：表格型数据
- `output/summary.md`：整理文档
- `output/renamed/`：重命名后的文件
- `output/renamed/发票信息汇总.xlsx`：Excel 汇总表，和重命名后的发票放在同一目录
- `output/verification-screenshots/`：税局公网验真截图
