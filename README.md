# Forja

**English** · [Português](README.pt-BR.md) · [Español](README.es.md) · [中文](README.zh-CN.md) · [Русский](README.ru.md) · [한국어](README.ko.md)

A Windows studio for making Counter-Strike 2 weapon finishes, from the first idea to the Steam Workshop. Paint the texture, see it on the real weapon in 3D, test the wear, check it against Valve's rules and send it through the official CS2 editor.

![The Atelier, with the texture and the weapon in 3D](docs/atelier.png)

## Features

### Painting
- **Layers, masks and selections** for the texture, with brushes, gradients, shapes, text, filters and PSD, PNG and TGA import.
- **3D bench**: the weapon's model beside the texture. Paint, pick parts and recolor straight on it.
- **Materials per part**: paint, metal, brushed metal, wood, carbon and checkered rubber, each with its own gloss and metal map.
- **Place artwork on the weapon**: drop an image on the model and it follows the shape, across the seams.
- **Wear simulator**: the five wear levels side by side, and a readability check at maximum wear.

### AI, if you want it
- **Create with AI**: give a theme and it makes the concept, paints each part, applies the finish and opens the project already reviewed.
- **Redo one spot**: select an area and write what you want there. Nothing outside the selection changes.
- **Free by default**: uses what is on your PC (Ollama, LM Studio, Automatic1111 or Forge) or free services. Nothing paid runs without showing the price and asking first.

### Checking and publishing
- **Inspection**: checks the texture against Valve's rules, each with its source and date, and takes you to the exact spot of each problem.
- **Publishing step by step**: installs the skin in the CS2 editor, takes the in-game photos, fills in the form and shows everything before sending. Nothing goes out without your confirmation.
- **References and trends**: search the Workshop, compare similarity and see which weapons have room for something new.

| Inspection | Create with AI |
| --- | --- |
| ![Inspection](docs/inspection.png) | ![Create with AI](docs/create.png) |

### App
- English, Portuguese, Spanish, Chinese, Russian and Korean, following Windows or your choice.
- Dark by default, with a light mode.
- Projects with folders, tags, templates, versions and a `.forja` file to move them between PCs.

| Home | Light mode |
| --- | --- |
| ![Home](docs/home.png) | ![Light mode](docs/light.png) |

## Install

Download from the latest release:

- `Forja-Setup-<version>.exe`: installer. Choose the language and the folder.
- `Forja-Portable-<version>.exe`: runs without installing.

The files are not code-signed, so Windows may show an "unknown app" warning.

You also need:

1. **Counter-Strike 2**, installed through Steam.
2. **CS2 Workshop Tools**, free: Steam > Counter-Strike 2 > Properties > DLC.
3. The **model reader**. Open *Environment* in Forja and click *Install model reader*.

The *Environment* page shows what is ready and what is missing.

## Where the weapon models come from

No Valve file comes with Forja or is in this repository. The app reads the models, textures and finish settings from the CS2 installed on your own PC, without changing the game, using [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat). It reads them again when the game updates.

## How it works

1. The list of finish styles and their limits is read from the Workshop Tools templates on your PC, so it matches the version you have.
2. The weapon's model and UV map are extracted once per game version and cached.
3. What you paint stays in layers. Exporting produces the `.tga` files in the format the editor expects.
4. The Inspection uses [`rules/cs2-workshop.json`](rules/cs2-workshop.json). Every rule has its official source and the date it was checked.
5. To publish, Forja works in Valve's own editor. You sign in to Steam in Steam's window, and the app never sees your password.

Projects stay on your PC, in `%APPDATA%\Forja`. AI and Steam keys are encrypted by Windows. Uninstalling does not delete your projects.

## Limits

- The 3D preview is close, not exact: the game's shader is not public. Check the result in the Workshop Item Editor.
- Following the rules does not mean a skin will be accepted. Valve decides.
- Taking photos and filling in the form use the CS2 window, so leave the mouse and keyboard alone while it works.
- Steam's legal agreement has to be read and accepted by you.
- AI images depend on the model. Drawing on your own PC needs a dedicated graphics card.
- Windows 10 and 11, x64 only, with a graphics card that supports WebGL 2.

## Build

Requires Node.js 24 or similar.

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run e2e
npm run dist
```

`npm run e2e` opens the real app off-screen with its own data folder and simulated AI, Steam and GitHub services, so it does not touch your projects or need the internet. Parts that need CS2 are skipped when it is not installed. Installers are written to `dist/`.

| Path | What's there |
| --- | --- |
| `src/main` | Windows, projects database, AI services, Steam, and everything the pages may ask for |
| `src/main/env`, `src/main/models` | Finding CS2 and reading the weapon models |
| `src/main/cs2` | The CS2 editor: installing the skin, photos and the Workshop form |
| `src/main/parsers` | Valve's file formats: VDF, KV3, `.vmat` and `.vcompmat` |
| `src/renderer/src/atelier` | The Atelier: painting engine, 3D bench, finish and wear, publishing |
| `src/renderer/src/pages` | The other pages |
| `src/shared` | Logic with no screen: layers, color, UV, materials, inspection, prompts |
| `src/shared/i18n` | All the text, in six languages |
| `rules` | Valve's rules, with source and date |
| `tests`, `e2e` | Automatic tests |

## Adapting it

- **Another language**: the Portuguese text in the code is the key. Copy `src/shared/i18n/en.json`, translate the values, and add the language in `src/shared/i18n/index.ts` and in `installerLanguages`. `npm run e2e:languages` opens every page and lists what was left untranslated.
- **Another AI service**: `src/shared/aiPresets.ts` has the list. Anything compatible with the OpenAI API works by address.
- **New rules from Valve**: edit `rules/cs2-workshop.json` and raise `version`. It can also be imported in *Settings*, without a new build.
- **Your own releases**: change `updatesRepo` in `src/main/settings.ts`. The update button only installs a file whose SHA-256 matches the one GitHub reports.
- Keep **Valve's files out of the repository**: read them from the person's own CS2.
- Keep the **selection check**: every retouch compares the pixels outside the selection and is cancelled if one changed.
- Keep the **confirmation before sending**, and never accept the Steam agreement for someone.
- Keep the **price warning** before any paid AI call.

## License

[MIT](LICENSE) © AjKaBaL

The license covers the code. The skins in the images are by AjKaBaL. Counter-Strike and Steam are trademarks of Valve Corporation, and this project is not affiliated with Valve.

## Credits

A personal project by [AjKaBaL](https://github.com/AjKaBaL).

Uses [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat), [three.js](https://threejs.org), [React](https://react.dev) and [Electron](https://www.electronjs.org).
