# Forja

[English](README.md) · [Português](README.pt-BR.md) · [Español](README.es.md) · **中文** · [Русский](README.ru.md) · [한국어](README.ko.md)

一款制作《反恐精英 2》武器涂装的 Windows 工具，从最初的想法一直到 Steam 创意工坊。绘制纹理，在真实武器的 3D 模型上查看，测试磨损，对照 Valve 的规则检查，再通过 CS2 官方编辑器提交。

![画室：纹理和 3D 武器](docs/atelier.png)

## 功能

### 绘制
- **图层、蒙版和选区**：直接用于纹理，带有画笔、渐变、形状、文字和滤镜，可导入 PSD、PNG 和 TGA。
- **3D 工作台**：武器模型就在纹理旁边，可以直接在模型上绘制、选择部件和换色。
- **每个部件单独的材质**：油漆、金属、拉丝金属、木材、碳纤维和网格橡胶，各有自己的光泽和金属贴图。
- **把图案放到武器上**：将图片拖到模型上，它会贴合形状并跨过接缝。
- **磨损模拟**：五个磨损等级并排显示，并检查最大磨损时图案是否仍然清楚。

### AI（可选）
- **用 AI 创建**：给出一个主题，它会完成概念、绘制每个部件、应用涂装，并打开已经检查过的项目。
- **只重做一处**：选中一个区域，写下想要的内容。选区以外不会有任何变化。
- **默认免费**：使用你电脑上已有的服务（Ollama、LM Studio、Automatic1111 或 Forge）或免费服务。付费服务一定会先显示价格并征求同意。

### 检查和发布
- **检查**：对照 Valve 的规则检查纹理，每条规则都有来源和日期，并能直接跳到问题所在的位置。
- **逐步发布**：把皮肤安装到 CS2 编辑器，在游戏内拍照，填写表单，并在提交前全部展示出来。没有你的确认，什么都不会发送。
- **参考和趋势**：搜索创意工坊，比较相似度，查看哪些武器还有新设计的空间。

| 检查 | 用 AI 创建 |
| --- | --- |
| ![检查](docs/inspection.png) | ![用 AI 创建](docs/create.png) |

### 应用
- 支持英语、葡萄牙语、西班牙语、中文、俄语和韩语，跟随 Windows 或你的选择。
- 默认深色，也有浅色模式。
- 项目支持文件夹、标签、模板和版本，并可用 `.forja` 文件在电脑之间转移。

| 首页 | 浅色模式 |
| --- | --- |
| ![首页](docs/home.png) | ![浅色模式](docs/light.png) |

## 安装

从最新版本下载：

- `Forja-Setup-<版本>.exe`：安装程序，可选择语言和文件夹。
- `Forja-Portable-<版本>.exe`：无需安装即可运行。

文件没有数字签名，所以 Windows 可能会显示“未知应用”警告。

你还需要：

1. 通过 Steam 安装的 **Counter-Strike 2**。
2. 免费的 **CS2 Workshop Tools**：Steam > Counter-Strike 2 > 属性 > DLC。
3. **模型读取器**。在 Forja 中打开*环境*，点击*安装模型读取器*。

*环境*页面会显示哪些已经就绪，哪些还缺少。

## 武器模型从哪里来

Forja 不附带任何 Valve 文件，这个仓库里也没有。应用使用 [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat) 从你自己电脑上安装的 CS2 读取模型、纹理和涂装设置，不会改动游戏。游戏更新后会重新读取。

## 工作原理

1. 涂装样式列表和各自的限制来自你电脑上的 Workshop Tools 模板，因此与你的版本一致。
2. 武器的模型和 UV 贴图在每个游戏版本只提取一次，然后缓存。
3. 你绘制的内容保存在图层中。导出时会生成编辑器所需格式的 `.tga` 文件。
4. 检查功能使用 [`rules/cs2-workshop.json`](rules/cs2-workshop.json)。每条规则都有官方来源和核对日期。
5. 发布时，Forja 在 Valve 自己的编辑器中操作。你在 Steam 的窗口里登录，应用不会看到你的密码。

项目保存在你的电脑上，位于 `%APPDATA%\Forja`。AI 和 Steam 的密钥由 Windows 加密。卸载不会删除你的项目。

## 限制

- 3D 预览很接近，但不完全准确：游戏的着色器没有公开。请在 Workshop Item Editor 中确认结果。
- 符合规则不代表皮肤会被接受。由 Valve 决定。
- 拍照和填写表单会使用 CS2 窗口，期间请不要动鼠标和键盘。
- Steam 的法律协议必须由你本人阅读并接受。
- AI 图片的效果取决于模型。在自己的电脑上生成需要独立显卡。
- 仅支持 x64 的 Windows 10 和 11，显卡需支持 WebGL 2。

## 构建

需要 Node.js 24 或相近版本。

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run e2e
npm run dist
```

`npm run e2e` 会在屏幕外打开真实的应用，使用单独的数据文件夹，并模拟 AI、Steam 和 GitHub 服务，所以不会碰到你的项目，也不需要联网。没有安装 CS2 时，会跳过需要它的部分。安装程序输出到 `dist/`。

| 路径 | 内容 |
| --- | --- |
| `src/main` | 窗口、项目数据库、AI 服务、Steam，以及页面可以请求的一切 |
| `src/main/env`、`src/main/models` | 查找 CS2 并读取武器模型 |
| `src/main/cs2` | CS2 编辑器：安装皮肤、拍照和创意工坊表单 |
| `src/main/parsers` | Valve 的文件格式：VDF、KV3、`.vmat` 和 `.vcompmat` |
| `src/renderer/src/atelier` | 画室：绘制引擎、3D 工作台、涂装和磨损、发布 |
| `src/renderer/src/pages` | 其他页面 |
| `src/shared` | 不含界面的逻辑：图层、颜色、UV、材质、检查、AI 提示词 |
| `src/shared/i18n` | 六种语言的全部文字 |
| `rules` | Valve 的规则，附来源和日期 |
| `tests`、`e2e` | 自动测试 |

## 改造

- **添加语言**：代码中的葡萄牙语文字就是键。复制 `src/shared/i18n/en.json`，翻译其中的值，并在 `src/shared/i18n/index.ts` 和 `installerLanguages` 中加入该语言。`npm run e2e:languages` 会打开每个页面并列出未翻译的内容。
- **添加 AI 服务**：列表在 `src/shared/aiPresets.ts`。凡是兼容 OpenAI API 的服务，填写地址即可使用。
- **Valve 的新规则**：编辑 `rules/cs2-workshop.json` 并提高 `version`。也可以在*设置*中导入，无需重新构建。
- **你自己的版本发布**：修改 `src/main/settings.ts` 中的 `updatesRepo`。更新按钮只会安装 SHA-256 与 GitHub 所示一致的文件。
- **不要把 Valve 的文件放进仓库**：应从使用者自己的 CS2 读取。
- 保留**选区检查**：每次修改都会比较选区外的像素，只要有一个变化就会取消。
- 保留**提交前的确认**，并且绝不替别人接受 Steam 协议。
- 保留付费 AI 调用前的**价格提示**。

## 许可证

[MIT](LICENSE) © AjKaBaL

许可证适用于代码。图片中的皮肤由 AjKaBaL 制作。Counter-Strike 和 Steam 是 Valve Corporation 的商标，本项目与 Valve 没有关联。

## 致谢

[AjKaBaL](https://github.com/AjKaBaL) 的个人项目。

使用了 [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat)、[three.js](https://threejs.org)、[React](https://react.dev) 和 [Electron](https://www.electronjs.org)。
