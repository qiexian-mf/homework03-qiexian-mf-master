// src/server.js
import * as webLib from './web-lib.js';
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("[DEBUG] server.js 開始執行");
console.log("[DEBUG] __dirname:", __dirname);

const configPath = path.join(__dirname, 'config.json');
console.log("[DEBUG] 嘗試讀取 config.json 路徑:", configPath);

fs.readFile(configPath, 'utf8', (err, data) => {
    if (err) {
        console.error("[ERROR] 無法讀取 config.json");
        console.error("  錯誤訊息:", err.message);
        console.error("  錯誤代碼:", err.code);
        console.error("  請確認 config.json 是否存在於 src/ 資料夾內");
        process.exit(1);
    }

    console.log("[DEBUG] config.json 讀取成功，內容長度:", data.length, "bytes");

    let config;
    try {
        config = JSON.parse(data);
        console.log("[DEBUG] config.json 解析成功");
        console.log("[DEBUG] root_directory:", config.root_directory);
        console.log("[DEBUG] redirect_map:", config.redirect_map);
    } catch (parseErr) {
        console.error("[ERROR] config.json JSON 格式無效");
        console.error("  解析錯誤:", parseErr.message);
        process.exit(1);
    }

    const rootDir = config.root_directory || "public";
    const redirectMap = config.redirect_map || {};

    // 因為 server.js 在 src/ 裡，所以要往上一層 .. 才能找到 public
    const rootDirFull = path.join(__dirname, "..", rootDir);
    console.log("[DEBUG] 伺服器根目錄 (rootDirFull):", rootDirFull);

    try {
        const server = new webLib.HTTPServer(rootDirFull, redirectMap);
        const PORT = 3000;

        server.listen(PORT, "localhost", () => {
            console.log(`[INFO] Server running at http://localhost:${PORT}`);
        });
    } catch (serverErr) {
        console.error("[ERROR] 建立 HTTPServer 失敗");
        console.error(serverErr);
        process.exit(1);
    }
});

console.log("[DEBUG] fs.readFile 已呼叫（非同步操作，後續請等待 callback）");