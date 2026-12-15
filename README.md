# RayTool

A browser tool for indoor radio (DAS) riser design: draw the network on a floor plan (cables, splitters / couplers,
antennas, leaky cables, signal sources), and get the link budget, line diagram, 3D view and PDF / Excel exports.

Everything runs in the browser; nothing is uploaded. Open `project/index.html` (or this repository's GitHub Pages
address) in Chrome or Edge.

## Start

- **Project password:** opened from this repository's GitHub Pages address, the tool asks for the project password
  (ask the project owner; the same as for the phone page). It downloads the project kept here (all floors and the CAD
  drawing, about 55 MB) and decrypts it in the browser, which keeps a copy, so later visits open it without the
  password. When a newer copy is uploaded, a note offers 更新. **檔案 › 載入網上專案（密碼）…** shows the password box again.
- **檔案 › 開啟樓層 JSON…** opens a floor model; **開啟全專案（.raytool）…** opens a whole project someone shared with you.
- Or start from a PDF floor plan: open it as the underlay, calibrate the scale (**校準比例**, K), then draw.
- Tools: 選取／移動 (V), 畫電纜 (L), 插入元件 (C), 插入天線 (A), 設為訊號源 (S), 點 TestPoint (P), 校準比例 (K);
  T turns all labels on / off; Y turns the yellow CAD marks on / off (a cable name that is not on the CAD drawing, or is
  used twice), for all floors. Select a cable to drag its bend points (double-click a handle to remove one, double-click
  the cable to add one).
- Work is kept in the browser; use **儲存樓層 JSON** / **儲存全專案** to keep a file.

## On a phone: RayTool 定位

Open `gps/` (this repository's GitHub Pages address + `/gps/`) on the phone. Type the project password (ask the project
owner) to load the project kept here, or load a `.raytool` project file, or tap 示範 for the demo. Tap 設定位置 and then
where you stand, 開始定位, 校準方向 (tap a point straight ahead), and walk: the dot moves with your steps and the compass.
Long-press the map to correct your position. Search for an antenna or TestPoint and tap 導航到這裏 for a walking route,
across floors by stairs and lifts (at the stair or lift, tap 已到 + the floor). When a TestPoint is recorded, tap it and
✓ 標記已記錄: it turns green with a tick, and the chips under the map count the floor (TP 已記錄 x/y). The project and the
marks stay on the phone.

## Notes

- The tool holds no project data, drawings or results. `gps/site.json` and `gps/site-*.bin` are one project for the
  editor and the phone page, encrypted (AES-256-GCM, key from the password by PBKDF2-SHA256, 600 000 rounds): without
  the password they cannot be read.
- Default naming follows `PRJ-RS-<floor>-<band>-<kind>-<number>`.
