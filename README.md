# 圓圓珍珠奶茶 · 滾動拆解

一個可以貼上網的單頁 3D 展示：滾動帶動鏡頭繞杯旋轉，後半段把一杯珍珠奶茶拆成
**封膜 / 杯身 / 茶底 / 珍珠** 四層。

整個專案只有一個 HTML 檔（CDN import map 載入 three.js）、一個 Blender 腳本、
一個 GLB、一份驗證腳本。

```
bubble-tea/
├── index.html            ← 唯一的網站成品（可直接部署）
├── scene.glb             ← Blender 產出的資產
├── tools/
│   ├── build_cup.py      ← Blender 程序化建模 + 匯出
│   ├── build-asset.mjs   ← 呼叫 headless Blender
│   └── serve.mjs         ← 零依賴靜態伺服器
├── tests/verify.mjs      ← 驗證器
├── goldens/              ← 截圖基準檔
└── report.json           ← 每次驗證的結果
```

## 快速開始

```bash
pnpm install            # 只有 playwright 一個 devDependency
pnpm build:asset        # Blender 無聲建模 → scene.glb（39320 tris / 0.73 MB）
pnpm serve              # http://127.0.0.1:4173/
pnpm verify             # 跑九項檢查，輸出 report.json
pnpm verify:selftest    # 負面對照：要求 harness 失敗
pnpm verify:update      # 重新錄製黃金檔
```

需要本機 Chrome（驗證器用 `channel: 'chrome'`，不另外下載 Chromium）。
Blender 路徑可用 `BLENDER_PATH=...` 覆寫，預設找 `../_install/Blender.app`。

## 驗證的五件事

| 檢查 | 類型 | 它在防什麼 |
|---|---|---|
| `glb-contract` | 結構 | 資產不是合法 glTF、節點改名、爆預算、檔案超過 5 MB |
| `camera@50` | 數值 | 滾到 50% 時鏡頭不在側面（x≈r₀、z≈0）——捲動對位錯位 |
| `golden@0..100` | 視覺 | 畫面喺渲染層面變了（材質、光照、破圖） |
| `explode-order` | 結構 | 拆解後圖層次序亂了（straw > film > tea > cup） |
| `no-errors` | 執行期 | console error、未捕捉例外、載入失敗 |

三種「形狀」刻意混在一起，因為真實專案就是這樣：

1. **契約式**（glb-contract）— 不需要瀏覽器，毫秒級，改資產就知爆唔爆。
2. **數值式**（camera@50）— 直接讀 `camera.position`，比像素穩定一萬倍。
3. **黃金檔**（golden）— 唯一捉得到「看起來就是怪」的方法，但最易 flaky。

### 黃金檔怎麼運作

第一次跑 `pnpm verify` 會把五個捲動位置的截圖寫入 `goldens/`（狀態 `recorded`）。
之後每次跑都會與基準比對，容許 `meanΔ ≤ 1.2` 且 99.6% 像素不變。
改了設計就 `pnpm verify:update` 重新錄一次，並在 commit 說明改了什麼。

實測：把茶底顏色由 `#c08a52` 改成灰色，五個 stop 全部報紅
（`meanΔ` 1.6–2.5、changed 4–8%），而 `camera@50` 仍然綠 —— 說明這兩種檢查
抓到的是不同種類的錯，不能互相取代。

### 證明它真的會失敗

```bash
pnpm verify:selftest
```

這個模式會把相機偷偷推歪 0.6 單位，然後**要求** `camera@50` 失敗。
如果它仍然通過，代表驗證器是假的 —— 一個永遠綠燈的測試等於沒有測試。

## 改成你自己的物件

1. 換掉 `tools/build_cup.py` 裡的 `build_*()`，物件命名要用 `classify()` 認得的
   前綴（`Cup` / `Tea` / `Film` / `Straw` / `Pearl_##`），因為 `index.html` 靠名字分組。
2. 在 `CONFIG.travel` 給每個部件一個拆解位置與旋轉。
3. 改 `CONFIG.camera` 的 `r0`（順帶更新 `tests/verify.mjs` 的斷言值）。
4. `pnpm verify -- --update` 重錄黃金檔。

## 已知限制

- 黃金檔綁死 **1280×800 / dpr 1 / 同一部機的 Chrome**。換機器或換 GPU 就要重錄；
  要跨機比對就得改用 perceptual hash 或把畫面降到低頻。
- 透明杯身用 `depthWrite: false`，係取捨：珍珠唔會被杯遮住，但杯嘅前後壁排序
  在極端角度可能出錯。
- three.js 由 CDN 載入，離線或 CDN 掛掉就開不了。要完全自足就把 `three` 打包進
  `vendor/` 再改 import map。
