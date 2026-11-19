# factorio-blueprint-editor

## Factorio 2.1.24 本地版

此分叉为蓝图库提供同源只读预览和完整编辑器，游戏原型和 PNG 取自本机的 Factorio 2.1.24 及其官方扩展。使用仓库指定的 Node 版本和 npm 12，在仓库根目录构建。

```powershell
npm ci
node tools/prepare-local-data.mjs --factorio-dir 'D:\LenovoSoftstore\Install\Steam\steamapps\common\Factorio'
npm run build:local
```

将 `packages/website/dist` 挂载在网站的 `/fbe/`。本站全屏编辑页位于 `/editor.html`。详情页使用 `/fbe/?embed=viewer`，自定义编辑界面使用 `/fbe/?embed=editor&shell=foundry`。两种模式都支持 `lang=zh-CN` 和 `lang=en`，建筑、配方和物品名取自对应语言的本机游戏数据。宿主页通过同源消息加载和保存当前子蓝图，并管理蓝图簿、快捷栏及 PNG 下载。

## 上游项目

![Factorio Blueprint Editor logo](./.github/logo.svg)

[![Website](https://img.shields.io/website-up-down-brightgreen-red/https/fbe.factorygamefan.com.svg?style=flat-square)](https://fbe.factorygamefan.com)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-blue.svg?style=flat-square)](./CONTRIBUTING.md)
&nbsp;&nbsp;_Badges are clickable!_

A feature-rich [Factorio](https://www.factorio.com) Blueprint Editor.
You can now edit your blueprints in the browser!

**This is not the same project as `teoxoy/factorio-blueprint-editor`.** It began
as a fork of it, and its author
[stepped away from that project in August 2026](https://github.com/teoxoy/factorio-blueprint-editor/issues/276).
This one is run by different people, under `FactoryGameFan`, with its own logo,
its own issue tracker and its own deployment at <https://fbe.factorygamefan.com>.
It adds Factorio 2.0 and Space Age support. Send bug reports and pull requests
here rather than upstream. The default branch is `wormeyman-space-age-support`,
not `master`.

![Preview](./.github/preview.png)

Sample blueprint: <https://fbe.factorygamefan.com/?source=https://pastebin.com/uc4n81GP>

Example blueprint book: <https://fbe.factorygamefan.com/?source=https://pastebin.com/Xp9u7NaA&index=1>

To share a blueprint, open Export and press Copy link. The link holds the whole
blueprint string after a `#`, as in `https://fbe.factorygamefan.com/#source=0eNq...`,
so it needs no server and never expires, but it is as long as the string. If a
link has a `?source=` too, that one wins.

## Features

- rendering and editing blueprints
- Factorio 2.0 and Space Age entities, tiles and signals
- history (undo/redo)
- copy and delete selections
- import blueprints and books from multiple sources
  (direct bp string, pastebin, hastebin, gist, gitlab, factorioprints,
  factorio.school, factoriobin, google docs)
- generating blueprint images
- oil outpost generator
- customizable keybinds
- "creative" entities
- read-only viewer on mobile, with pan and pinch-to-zoom

## Contributing

Check out [this readme](./CONTRIBUTING.md) if you are interested in contributing.

## Credits

Thanks to [Teoxoy](https://github.com/teoxoy) for building the editor this
project grew out of, and for eight years of work on it.

Thanks to all contributors!

Thanks to everyone who submitted bugs and feature requests on github and doorbell.io!

Thanks to the factorio player GamesDan for reporting a lot of issues via doorbell!
