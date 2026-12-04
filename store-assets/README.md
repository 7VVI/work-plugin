# 商店素材（Chrome Web Store / Edge 加载项）

这些文件由真实扩展 + 演示数据自动生成，可直接上传到商店后台。

## 文件清单

| 文件 | 尺寸 | 格式 | 对应商店字段 |
| --- | --- | --- | --- |
| `icon-128.png` | 128×128 | PNG (RGBA) | 商店图标 |
| `screenshot-1-autofill.png` | 1280×800 | PNG 24-bit | 屏幕截图 1（登录页自动填充） |
| `screenshot-2-systems.png` | 1280×800 | PNG 24-bit | 屏幕截图 2（系统资产） |
| `screenshot-3-servers.png` | 1280×800 | PNG 24-bit | 屏幕截图 3（服务器清单） |
| `screenshot-4-middlewares.png` | 1280×800 | PNG 24-bit | 屏幕截图 4（中间件连接信息） |
| `screenshot-5-configs.png` | 1280×800 | PNG 24-bit | 屏幕截图 5（多环境配置） |
| `screenshot-6-notes.png` | 1280×800 | PNG 24-bit | 可选第 6 张（内置笔记，商店上限 5 张） |
| `promo-small-440x280.png` | 440×280 | PNG 24-bit | 小型宣传图块 |
| `promo-large-1400x560.png` | 1400×560 | PNG 24-bit | 最大型宣传图块 |

规格核对：截图与宣传图块均为 JPEG / 24 位 PNG（无 alpha 通道）；截图尺寸为 1280×800；宣传图块尺寸与要求一致。

## 宣传视频

商店的「全球通用的宣传视频」是可选字段，需要人工录制后填 YouTube 链接，这里没有生成。建议录屏脚本（30–60 秒）：

1. 在已保存的登录页停留 2 秒 → 账号面板自动弹出，鼠标在 3 个账号间移动，点击其中一个完成填充；
2. 打开扩展的 Dock 主面板，切到「服务器」，点「连接」展示终端；
3. 切到「中间件」，点「复制连接信息」；
4. 切到「笔记」，展开大纲并输入一行文字（展示自动保存）；
5. 结尾回到系统列表，显示分组筛选与环境筛选。

## 演示数据

截图里的系统、服务器、中间件、配置和笔记都是脚本内置的虚构数据（`example.com` 域名、`10.20.x.x` 内网地址），不包含任何真实业务信息。

## 重新生成

```bash
npm run build                          # 生成 dist/
node scripts/store-assets/capture.mjs  # 用 Chrome/Edge 加载扩展并截图 → store-assets/raw/
python scripts/store-assets/compose.py # 合成图标、截图、宣传图块 → store-assets/
```

- `capture.mjs` 会自动在 `C:/Program Files (x86)/Microsoft/Edge/...`、Chrome 等常见路径中找浏览器，也可以用 `CHROME_PATH` 指定。
- 截图基于 1280×720 的视口，合成时在顶部加 80px 说明条，正好 1280×800。
- 原始截图、面板坐标保存在 `store-assets/raw/`，方便只重跑合成步骤（改文案/配色不需要重新截图）。

## 调整文案与配色

- 截图顶部说明条文案：`scripts/store-assets/compose.py` 里的 `SCREENSHOTS` 列表。
- 宣传图块文案与配色：同文件的 `build_promo_small()` / `build_promo_large()`。
- 品牌图标：`public/icons/icon.svg`（脚本会去掉外阴影并裁到圆角矩形本身）。
