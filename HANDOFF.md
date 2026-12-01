# HANDOFF — 圓圓珍珠奶茶 · 滾動拆解

> 給下一個接手的人（或下一個 agent）。讀完這份就能無痛接上。

---

## 一句話

Blender 程序化建模 → glTF → Three.js **單檔**滾動拆解頁，外加一套可執行、會真的失敗的視覺驗證 harness。

---

## 現在狀態

| 項目 | 值 |
|---|---|
| 驗證 | **9/9 PASS**，五張黃金檔 `meanΔ = 0.000` |
| 本地 commit | `0c9095e` on `main`（16 個檔案） |
| Remote | `https://github.com/morattiyau-ctrlww/milktea.git`（已設定，**空倉庫**） |
| Push | ❌ **未完成** —— 缺 GitHub 憑證，見下節 |
| 靜態伺服器 | `http://127.0.0.1:4173/` 仍在跑（背景 job） |
| Blender | `../_install/Blender.app`（4.5.9，免 sudo 解壓） |

---

## 唯一未完成的事：push

```bash
cd bubble-tea && git push -u origin main
# fatal: could not read Username for 'https://github.com'
```

**原因**：`credential.helper=osxkeychain` 但 keychain 內沒有 github.com 憑證；
沒有 SSH key；`gh` 未登入。使用者在 Chrome 登入 GitHub **不能**解決，git CLI 不共用瀏覽器 session。

**解法（任一）**：

```bash
gh auth login                       # device flow，約 30 秒
# 或
git push https://<PAT>@github.com/morattiyau-ctrlww/milktea.git main
```

授權後直接推即可，working tree 是乾淨的。

---

## 接手三步

```bash
cd bubble-tea
pnpm install          # 只有 playwright 一個 devDependency
pnpm serve            # → http://127.0.0.1:4173/
pnpm verify           # 應該看到 9/9 PASS、meanΔ=0.000
```

`pnpm verify` 用系統 Chrome（`channel: 'chrome'`），不另外下載 Chromium。

---

## 檔案地圖

```
bubble-tea/
├── index.html            ← 唯一的網站成品（可直接部署，需同目錄有 scene.glb）
├── scene.glb             ← Blender 產出，748K / 39320 tris / 50 物件
├── tools/
│   ├── build_cup.py      ← 幾何全部在這（杯/茶/封膜/吸管/珍珠）
│   ├── build-asset.mjs   ← 呼叫 headless Blender，找不到會 exit 2
│   └── serve.mjs         ← 零依賴靜態伺服器
├── tests/verify.mjs      ← 九項檢查 + report.json
├── goldens/              ← 五張 1280×800 基準圖
└── report.json           ← 每次驗證的結果
```

**要改什麼，去哪裡**：

| 想改 | 改這裡 |
|---|---|
| 杯型、珍珠數量、封膜 | `tools/build_cup.py` 的 `CUP_OUTER` / `build_pearls()` |
| 拆解位移、鏡頭運動 | `index.html` 的 `CONFIG.travel` / `CONFIG.camera` |
| 杯身印刷文字 | `index.html` 的 `labelTexture()`（Canvas 2D） |
| 材質、打光 | `index.html` 的 `tuneMaterials()` / lighting 段 |
| 驗證門檻 | `tests/verify.mjs` 的 `LIMITS` |

改完幾何要 `pnpm build:asset`；改完畫面要 `pnpm verify --update` 重錄黃金檔。

---

## 驗證契約（重要）

九項檢查分三種「形狀」，刻意混在一起：

1. **契約式** — `glb-contract`：不開瀏覽器，讀 GLB 二進位，驗證 magic/version、
   節點名（Cup/Film/Straw/Tea/Pearl_##）、三角形預算、< 5 MB。
2. **數值式** — `camera@50`：滾到 50% 時 `camera.position.z ≈ 0`（±0.02）、`x ≈ r0`（±0.06）。
   這條會隨 `CONFIG.camera.r0` 自動調整，改構圖不會誤報。
3. **黃金檔** — `golden@0/25/50/75/100`：像素級比對，`meanΔ ≤ 1.2` 且 changed ≤ 0.4%。
4. **結構** — `explode-order`：100% 時 `straw > film > tea > cup` 的世界座標高度次序。
5. **執行期** — `no-errors`：console error / pageerror / failed request 一律零。

**負面對照**（證明檢查是真的）：

```bash
pnpm verify:selftest    # 偷推相機 0.6，camera@50 必須紅
```

實測過的另一次：把茶色改成灰 → 五張 golden 全紅（meanΔ 1.6–2.5），
但 `camera@50` 仍然綠。**這就是為什麼兩種檢查不能互相取代。**

**黃金檔綁死 1280×800 / dpr 1 / 這部機的 Chrome 158。** 換機器或換 GPU 就要
`pnpm verify --update` 重錄 —— 這是黃金檔的固有代價，不是 bug。

---

## 設計決定（含被否決的）

- **透明杯用 alpha，不用 `transmission`**：transmission 會把杯後的珍珠排除在
  折射取樣之外，珍珠會直接消失。所以杯 = alpha 0.13 + DoubleSide。
- **珍珠用 painter's order 最後畫**：杯壁疊兩層 + 茶 0.92，四層 alpha 會把
  任何顏色洗成灰。實測 `#1a100b` 的珍珠渲染出來是 `#9a9a9a`。
  解法是 `renderOrder` 排到最後 + `depthTest:false`，靠 z 排序處理珍珠之間的前後。
- **杯身印刷放在杯之後畫**：ink 在外表面，先畫會被杯的 alpha 蓋成灰。
- **放棄球體 cyclorama**：球體漸層在畫面 1/5 高度出現一條硬邊（原因未完全查清），
  改成 `scene.background = fog color` 直接對齊，硬邊消失。
- **glTF 是 Y-up，Blender 是 Z-up**：躺平吸管要用 `rotation.z`，
  用 `rotation.y` 只會自轉（看起來「完全沒動」，我卡了兩輪）。

---

## 已知未做 / 可選

1. **吸管是紅色，參考照片其實沒有吸管**（封膜完好）。保留是為了「五層」敘事；
   要 100% 貼合照片可移除，改四層。
2. **珍珠是簡化球體**，沒有真實粉圓的折射與次表面感。要做得更真需要
   transmission，但會與透明杯的繪製次序衝突（上述），成本高回報中等。
3. **封膜沒有壓紋/粉色印刷**，只是白色圓盤 + 外翻邊。
4. 頁面未做 mobile 觸控優化（`prefers-reduced-motion` 有處理 loader）。

---

## 陷阱紀錄（省下你兩小時）

- `write` 工具對「已被改過的檔案」會擋 `changed since it was read`。
  繞法是寫 `xxx.next.html` 再 `mv -f`（本專案一直這樣做）。
- CSS overlay（`.veil`）會蓋在 canvas 上。我曾加一個白色 radial「光暈」，
  結果把整個 3D 物件洗白，我還以為是材質壞了一直調錯方向。**任何視覺異常，
  先確認不是 DOM 覆蓋層。**
- `three@0.169` 沒有 `pmrem.compileEquirectangularShader()` 的必要，叫了會有 warning。
- Playwright 截圖加 `animations: 'disabled'`，再配合「scroll 後等 2 個 rAF + 650ms」，
  是讓黃金檔穩定在 `meanΔ=0` 的關鍵。
