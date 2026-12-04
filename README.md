# Hexaboa

<img src="assets/icon.png" alt="Hexaboa logo" width="96" align="right">

A graphical version manager for **Node.js** and **Python** on Windows.

Hexaboa does what `nvm-windows` and `pyenv-win` do — install several versions side by side and pick which one is the global default — but with windows and buttons instead of commands. It needs no administrator rights.

> The interface is currently in Spanish.

![Hexaboa home screen showing the global Node.js and Python versions](docs/screenshots/home.png)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Install](#install)
- [Getting started](#getting-started)
- [How it works](#how-it-works)
- [Where packages are stored](#where-packages-are-stored)
- [Using it alongside other version managers](#using-it-alongside-other-version-managers)
- [Uninstalling Hexaboa](#uninstalling-hexaboa)
- [Limitations](#limitations)
- [Building from source](#building-from-source)
- [Project structure](#project-structure)
- [Releasing](#releasing)
- [License](#license)

## Features

- **Install many versions** of Node.js and Python with one click. Downloads show progress, can be cancelled, and can run in parallel.
- **Switch the global version instantly**, from the home screen or with *Usar como global* on any installed version. Open terminals pick up the change without restarting.
- **One-click Windows integration.** A single button adds Hexaboa to your user `PATH` so `node`, `npm`, `python` and `pip` work in every terminal. It can be turned off again, and the previous `PATH` is backed up first.
- **Diagnostics.** The *Sistema* screen shows which `node`, `npm`, `python` and `pip` a new terminal would actually run, and warns when another installation takes priority.
- **Projects.** Add a folder and Hexaboa reads `.nvmrc`, `.node-version`, `package.json` (`engines.node`), `.python-version` and `pyproject.toml` (`requires-python`). It tells you which version the project asks for, offers to install it, and opens a terminal already set up for it.
- **Per-version terminal.** Open PowerShell with one specific version at the front of `PATH`, without changing the global one.
- **Version guidance.** Labels for LTS, active support, security-only and end-of-life releases, plus a notice when a newer patch exists for a line you have installed.
- **Verified downloads.** Every package is checked against its published hash (SHA-256 for Node.js, SHA-512 for Python) before it is installed.
- **Works offline** with the last version list it downloaded. Light and dark themes. Configurable Node.js download mirror.

## Requirements

- Windows 10 (version 1803 or later) or Windows 11, 64-bit.
- Internet access to `nodejs.org` and `api.nuget.org` to download versions. `endoflife.date` is used for support labels and is optional.
- No administrator rights. Nothing else needs to be installed first — not even Node.js or Python.

## Install

1. Download the latest `Hexaboa-…-win-x64.zip` from the [Releases](../../releases) page.
2. Extract the whole folder anywhere you like, for example `C:\Tools\Hexaboa`.
3. Run `Hexaboa.exe`.

The executable depends on the files next to it, so keep the folder together; copying `Hexaboa.exe` alone will not work.

The build is not code-signed. The first time you run it, Windows SmartScreen may show *Windows protected your PC*; choose **More info → Run anyway**. Managed corporate machines may block unsigned executables altogether.

## Getting started

1. **Install a version.** On the home screen (*Inicio*), click the recommended version for Node.js or Python. To pick a different one, open the *Node.js* or *Python* page, find it under *Disponibles para instalar* and click *Instalar*. The first version you install becomes the global one automatically.
2. **Connect Hexaboa to Windows.** Click *Activar integración* (on the home banner or in *Sistema*). This is needed once.
3. **Open a new terminal** and check:

   ```powershell
   node -v
   ```

   ```powershell
   python --version
   ```

4. **Switch versions** whenever you want: install another version and click *Usar como global*, or use the drop-down on the home screen. The switch is immediate.

Terminals that were already open before step 2 keep their old `PATH`; close and reopen them. After that, switching versions never requires reopening anything.

### Finding a version

The list shows *Recomendadas* by default: the newest release of every line that is still supported. Switch to *Todas* for the full history, type in the search box (for example `20` or `3.12`), or tick *Incluir pre-releases*.

| Node.js | Python |
| --- | --- |
| ![Node.js page with installed and available versions](docs/screenshots/node.png) | ![Python page with installed and available versions](docs/screenshots/python.png) |

### Working on a project with a different version

Open *Proyectos*, click *Agregar carpeta* and choose the project folder. For each runtime the project declares, Hexaboa shows the requested version and whether an installed one satisfies it. *Abrir terminal* opens PowerShell in that folder with the matching versions first in `PATH`; your global versions are not touched.

## How it works

Hexaboa never runs installers and never writes outside your user profile.

| What | Where |
| --- | --- |
| Installed versions | `%LOCALAPPDATA%\Hexaboa\versions\<node\|python>\<version>` |
| Global version | `%LOCALAPPDATA%\Hexaboa\current\<node\|python>` — a directory junction pointing at the chosen version |
| Download cache and version lists | `%LOCALAPPDATA%\Hexaboa\cache` |
| Settings and `PATH` backups | `%APPDATA%\Hexaboa` |

**Installing** downloads the official package, verifies its hash, extracts it into a temporary folder and renames it into place, so an interrupted install never leaves a half-installed version behind.

- Node.js comes from the official Windows zip at `nodejs.org/dist`, which includes `npm`, `npx` and `corepack`.
- Python comes from the official python.org package published on NuGet, which includes `pip` and `venv`.

**Switching the global version** only repoints the junction in `current\`. Junctions do not need administrator rights, and because `PATH` refers to the junction rather than to a specific version, running terminals see the new version straight away.

**Windows integration** prepends three entries to your *user* `PATH` (stored in `HKCU\Environment`) and notifies Windows of the change:

```
%LOCALAPPDATA%\Hexaboa\current\node
%LOCALAPPDATA%\Hexaboa\current\python
%LOCALAPPDATA%\Hexaboa\current\python\Scripts
```

Before every change the previous value is saved to `%APPDATA%\Hexaboa\path-backup-<timestamp>.txt` (the ten most recent are kept). *Desactivar* removes exactly those entries and nothing else.

## Where packages are stored

| You run | Packages go to | Shared between versions? |
| --- | --- | --- |
| `pip install <pkg>` | `versions\python\<version>\Lib\site-packages` | No |
| Commands installed by pip | `versions\python\<version>\Scripts` | No |
| `pip install` inside a virtual environment | The virtual environment's folder | — |
| `npm install` in a project | The project's `node_modules` | — |
| `npm install -g <pkg>` | `versions\node\<version>\node_modules`, with the command in the version folder | No |

Global packages therefore belong to the version they were installed with: after switching versions you need to install them again, and uninstalling a version from Hexaboa removes them with it. For Python projects, prefer a virtual environment.

The download caches of the tools themselves live outside Hexaboa, in `%LOCALAPPDATA%\npm-cache` and `%LOCALAPPDATA%\pip\Cache`.

## Using it alongside other version managers

Hexaboa keeps everything in its own folders and does not read or modify `nvm-windows`, `pyenv-win`, Volta, fnm, Conda or an official installer. Until you enable the Windows integration, nothing about your existing setup changes.

Once enabled, priority is decided by `PATH` order:

- Hexaboa goes first in the **user** `PATH`, so it wins over any tool installed per-user.
- Windows always searches the **system** `PATH` before the user one. If Node.js or Python is installed system-wide (for example in `C:\Program Files\nodejs`), that installation wins. The *Sistema* screen detects this and offers a button to open the Windows environment-variable editor so you can remove the entry.

## Uninstalling Hexaboa

1. In *Sistema*, click *Desactivar* to remove Hexaboa from your `PATH`.
2. Close Hexaboa and delete its application folder.
3. Delete `%LOCALAPPDATA%\Hexaboa` (installed versions) and `%APPDATA%\Hexaboa` (settings).

## Limitations

- **No tkinter.** The NuGet build of Python does not ship Tcl/Tk.
- **Older Python lines stop at their last binary release.** python.org does not publish Windows binaries for security-only releases, so those are not available.
- **No project auto-switching.** Versions do not change automatically when you `cd` into a folder; use *Abrir terminal* in *Proyectos*.
- **Changing the versions folder does not move existing versions.** Move them by hand or reinstall them.
- **Published builds are x64 only** and unsigned.
- **Spanish interface only**, for now.

## Building from source

You need a current LTS release of Node.js — which you can install with Hexaboa itself.

```powershell
npm install
```

Run in development mode:

```powershell
npm start
```

Build the distributable folder `dist\Hexaboa-win32-x64`:

```powershell
npm run dist
```

Regenerate `assets/icon.png` and `assets/icon.ico` after editing `assets/logo.svg`:

```powershell
npm run icon
```

Run the end-to-end test of the core. It downloads and installs real versions into a temporary folder, switches between them and uninstalls one; it does not touch your `PATH` or your real installation:

```powershell
npm run test:core
```

Two environment variables redirect Hexaboa to throwaway folders, which is useful while developing:

| Variable | Effect |
| --- | --- |
| `HEXABOA_HOME` | Folder used for versions instead of `%LOCALAPPDATA%\Hexaboa` |
| `HEXABOA_CONFIG_DIR` | Folder used for settings instead of `%APPDATA%\Hexaboa` |

## Project structure

```
assets/            Logo (SVG) and generated icons
scripts/           Core test and icon generator
src/core/          Logic with no UI dependency
  config.js        Settings and folder layout
  http.js          Downloads with progress and hashing
  providers.js     Where Node.js and Python versions come from and how they are unpacked
  manager.js       Install, uninstall and global-version junctions
  winenv.js        User PATH integration, diagnostics, per-version terminal
  projects.js      Detection of the versions a project asks for
  util.js          Version comparison and range matching
src/main/          Electron main process and IPC handlers
src/renderer/      Interface: plain HTML, CSS and JavaScript, no framework
```

The app is built with [Electron](https://www.electronjs.org/). The renderer runs sandboxed with context isolation and talks to the main process only through the small API exposed in `src/main/preload.js`.

## Releasing

1. Update `version` in `package.json` and commit.
2. Tag the commit, for example `v1.0.0`, and push the tag.
3. Run `npm run dist` and zip the resulting `dist\Hexaboa-win32-x64` folder.
4. Create a GitHub release for the tag and attach the zip.

## License

MIT.

Hexaboa is an independent project. It is not affiliated with or endorsed by the Node.js project (OpenJS Foundation) or the Python Software Foundation; "Node.js" and "Python" are trademarks of their respective owners.
