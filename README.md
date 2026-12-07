# RayTool

A browser tool for indoor radio (DAS) riser design: draw the network on a floor plan (cables, splitters / couplers,
antennas, leaky cables, signal sources), and get the link budget, line diagram, 3D view and PDF / Excel exports.

Everything runs in the browser; nothing is uploaded. Open `project/index.html` (or this repository's GitHub Pages
address) in Chrome or Edge.

## Start

- **檔案 › 開啟樓層 JSON…** opens a floor model; **開啟全專案（.raytool）…** opens a whole project someone shared with you.
- Or start from a PDF floor plan: open it as the underlay, calibrate the scale (**校準比例**, K), then draw.
- Tools: 選取／移動 (V), 畫電纜 (L), 插入元件 (C), 插入天線 (A), 設為訊號源 (S), 點 TestPoint (P), 校準比例 (K);
  T turns all labels on / off. Select a cable to drag its bend points (double-click a handle to remove one, double-click
  the cable to add one).
- Work is kept in the browser; use **儲存樓層 JSON** / **儲存全專案** to keep a file.

## On a phone: RayTool 定位

Open `gps/` (this repository's GitHub Pages address + `/gps/`) on the phone and load a `.raytool` project file (or tap
示範 for the demo). Tap 設定位置 and then where you stand, 開始定位, 校準方向 (tap a point straight ahead), and walk: the dot
moves with your steps and the compass. Long-press the map to correct your position. The project file stays on the phone.

## Notes

- This package holds the tool only. No project data, drawings or results are included.
- Default naming follows `PRJ-RS-<floor>-<band>-<kind>-<number>`.
