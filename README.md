# DragAndDrop3D

A Windows desktop modeler for Minecraft models. You build models from pixel-snapped cubes in a 3D workspace, texture them with Minecraft's entity **box UV** layout, and export Java entity models, block/item JSON, Blockbench projects or FBX.

Built with Electron and Three.js. One unit in the workspace is one Minecraft pixel (16 px = 1 block). The ground is at y = 0 and the workspace centre is x = z = 0.

## Getting the .exe

* **From GitHub Actions:** every push runs the *Build Windows app* workflow on a Windows runner. Download the `DragAndDrop3D-windows` artifact from the run. It contains:
  * `DragAndDrop3D-Setup-x.y.z.exe`, the installer. It also registers `.dd3d` project files.
  * `DragAndDrop3D-Portable-x.y.z.exe`, a single exe that runs without installing.
* **Tagged releases:** push a tag such as `v1.0.0` and both exes are attached to a GitHub release.
* **Build locally on Windows:**
  ```
  npm ci
  npm run dist:win
  ```
  Output goes to `release/`.
* **Build on Linux/macOS without Wine:** `npm run dist:win:zip` makes `release/DragAndDrop3D-x.y.z-win.zip`. Unzip it on Windows and run `DragAndDrop3D.exe`. This build has the default Electron icon.

Development: `npm install`, then `npm start` (builds and launches Electron). Tests: `npm test`.

## Workspace

| Action | How |
|---|---|
| Orbit / pan / zoom (Free view) | Left-drag / right- or middle-drag / mouse wheel |
| Lock the camera to a view | Toolbar, or `1` Front, `Ctrl+1` Back, `3` Right, `Ctrl+3` Left, `7` Top, `Ctrl+7` Bottom |
| Unlock (Free orbit) | `5` or `0` |
| Pan / zoom in a locked view | Drag (right/middle, or left with Select), wheel zooms to the cursor |
| Frame selection | `F` |

Locked views use an orthographic camera and show a pixel grid. The model's front faces north (−Z). The **Front** view looks at it from that side.

**Reference images:** use *Import image…* in the right panel. One image can be used on several views. Use *+ Use on another view* (or ⧉ to copy a placement's settings), so a single reference sheet with front, side and top drawings can feed every view. Each placement has its own settings:
* **Region:** *Crop…* opens the image so you can drag the part of the sheet that belongs to that view.
* **Width:** in model pixels. *1:1* makes one image pixel equal one model pixel.
* **Offset, opacity and flip.**
* **In 3D:** optionally show the placement in the free 3D view.

A placement shows behind the geometry whenever its view is locked, so switching views switches the reference automatically. *Go* jumps to that view.

**Opacity slider:** makes all geometry see-through so you can trace a reference.

**MC block** (toolbar): shows a 16×16×16 Minecraft block with a pixel grid, under the floor (the ground block the model stands on, y −16 to 0; the default), on the floor at the centre, or beside the model, so you can judge size. It can't be selected and is never part of the model or exports.

## Creation tools (locked views only)

If you pick one of these tools while in Free view, the camera snaps to the closest locked view.

* **Box (`B`):** press on one pixel corner and drag to the opposite corner. Both points snap to the nearest pixel corner. Depth is ignored while drawing: the box is centred on the workspace centre (depth 0) along the view axis. When you release, the **Depth** box under the view is focused. Type the depth and press Enter. Odd depths stay centred, giving .5 coordinates.
* **Point → Point (`P`):** makes rotated blocks.
  1. Click the first corner. It snaps to a pixel corner.
  2. Click the second corner. Its direction comes from the nearest pixel corner and sets the block's rotation. With Pixel snap on, the edge length is rounded to whole pixels, so the block's size stays pixel perfect.
  3. Click the third point. It is locked at 90° to the first edge and to whole-pixel lengths.
     Right-click (or `Ctrl+Z`) removes the last placed point.
  4. The fourth corner is completed automatically. Set the depth, which is centred on 0 along the view axis.

  The block's rotation is the angle of the first edge, around the view's axis.

New geometry goes into the selected group if that group isn't rotated. Otherwise it goes to the root.

**Changing depth later:** while Box or Point→Point is active, the **Depth** box (− / value / +) stays at the bottom of the view for the selected block. Depth always runs along the axis of the view the block was *made* in, and the block grows equally in both directions around its centre. So you can draw a shape in Front, switch to Right or Top, and thicken it while seeing the result. With these tools active, select a block with a plain click (Box) or Ctrl+click (either tool), or use the outliner.

## Editing

* **Move (`W`), Rotate (`E`), Scale (`R`):** gizmo tools. With **Pixel snap** on (toolbar):
  * Move steps one whole pixel at a time, and the geometry itself lands on the pixel grid. For a cube that isn't rotated (or is rotated by multiples of 90°), its box corners land on pixel corners. For rotated blocks and groups, the pivot does. This holds inside rotated or offset groups too. With *Local* on, moves step in whole pixels along the object's own axes.
  * Rotate snaps to the chosen angle (22.5° by default).

  Turn Pixel snap off for free moves and rotations.

  **Scale** always resizes in whole pixels, live, whether or not Pixel snap is on.
* **Snap to pixels** (Properties panel) repairs existing geometry. It rounds sizes and box offsets to whole pixels and nudges the selection (and everything in selected groups) onto the pixel grid by less than a pixel. Select all (`Ctrl+A`) first to fix a whole model.
* **Groups:** *+ Group*, or *Group sel.* (`Ctrl+G`). A group has its own pivot (origin) and rotation, and the transforms of the cubes inside are relative to it. Drag rows in the outliner to re-parent or re-order. Drop onto empty space below the rows to move something back to the root. Moving a cube into or out of a group never moves it in the workspace: its pivot and rotation are recalculated to compensate. Double-click a name to rename it.
* **Mirror X / Y / Z:** mirrors the selection across the workspace centre on that axis. Rotations, pivots and whole groups are mirrored too.
  * *Make a mirrored copy* (default) keeps the original. Unchecked, the selection itself is flipped. A copy's name swaps left/right, if present.
  * *Mirror UV (share texture)* makes the copy reuse the original's UV with the texture flipped, like Minecraft's `mirror()`, instead of taking its own texture space. Auto UV pack keeps linked cubes on their source. *Unlink* in Properties gives a cube its own UV again.
  * Minecraft can only flip textures across X, so Y/Z mirrors share the texture without flipping it.
* **Properties panel:** set pivot, rotation, from, size, UV offset and **base colour** exactly. The base colour is a solid colour, not a texture.
* **Inflate** (Properties): grows a block on every side by a fractional amount without changing its pixel/UV size, like Minecraft armour or a skin's second layer (`CubeDeformation`). Typical values are 0.25 and 0.5. Java and Blockbench exports keep it as inflate. Block JSON has no inflate, so it is baked into the element bounds.
* `Ctrl+Z` undo and `Ctrl+R` redo (also `Ctrl+Y` / `Ctrl+Shift+Z`). They work everywhere, even while a text field has focus. Texture edits (painting, packing, clearing, imports) are undoable too.
* `Ctrl+D` duplicate, `Del` delete, `Ctrl+A` select all, `T` texture preview.

## Textures (Texture / UV mode)

Every cube uses Minecraft's entity box-UV net (2·(w+d) × (d+h) texels from its UV offset), so textures work directly with `texOffs(u, v)`.

* **Manual layout:** drag nets in the UV editor. They snap to whole texels. With *Move pixels with dragged UVs* on, the painted pixels move with the net.
* **Auto UV pack:** packs every net into the smallest canvas and sets the canvas size. Sizes are 4, 8, 16, 32, 64… on each side.
* **Fill block colours:** paints each net with its cube's base colour.
* **Paint / Erase / Pick:** basic pixel editing.
* **Import PNG… / Export PNG…:** load a texture to preview on the model (toggle *Texture* in the toolbar), or save the current one.
* **Texture memories:** *Save to memory…* stores the texture together with which cube each UV region belongs to. When you add or remove geometry and run **Auto UV pack** again, every cube that still matches (same cube, same size) gets its old pixels copied into its new location. This works for the current texture and for every saved memory. Cubes that changed or are new are filled with their base colour. *Apply* reloads a memory and moves matching cubes back to the UVs it was painted for.

## Files

* **Save / Open (`Ctrl+S` / `Ctrl+O`):** `.dd3d` project files contain geometry, groups, the texture, memories and reference images.
* **Export ▾**
  * **Java entity model (.java):** a `LayerDefinition`-based `EntityModel` (Mojang mappings). You choose the target: 1.17–1.20.6, 1.21–1.21.1 or 1.21.2+. Unrotated cubes become boxes of their group's part, and rotated cubes become child parts. Root-level cubes go into a `bb_main` part.
  * **Block / item model (.json):** the workspace centre maps to the block centre (8, 0, 8). Elements keep the box-UV face mapping and include `texture_size`. The exporter warns about multi-axis rotations and angles other than ±22.5/±45, which vanilla block models don't support.
  * **Blockbench (.bbmodel):** a Modded Entity project with box UV, groups and the embedded texture.
  * **FBX (.fbx):** ASCII FBX 7.4 with groups as nulls and cubes as meshes. Pivots, rotations and UVs are kept. The texture PNG is written next to it. 1 unit = 1 pixel.

## Project layout

```
electron/      main process (window, native file dialogs) and preload bridge
src/model.js   scene graph (groups/cubes), transforms, undo history
src/viewport.js  Three.js workspace, locked views, Box & Point→Point tools, gizmos
src/uv.js      box-UV maths, MaxRects packer, texture store and memories
src/uveditor.js  2D UV/texture editor
src/exporters/ java, block JSON, bbmodel and FBX writers
tests/         unit tests (node --test)
```
