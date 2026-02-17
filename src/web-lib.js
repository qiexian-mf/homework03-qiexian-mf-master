import * as path from "path";
import * as net from "net";
import * as fs from "fs";
import MarkdownIt from "markdown-it";

const MIME_TYPES = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "html": "text/html",
    "css": "text/css",
    "txt": "text/plain",
    "json": "application/json",
    "md": "text/plain",      // 我們會在處理時轉成 html
    "markdown": "text/plain"
};

/**
 * returns the extension of a file name (for example, foo.md returns md)
 * @param fileName (String)
 * @return extension (String)
 */
function getExtension(fileName) {
    const formatPath = path.extname(fileName).toLowerCase();
    if (formatPath.startsWith(".")) {
        return formatPath.substring(1);
    }
    return formatPath;
}

/**
 * determines the type of file from a file's extension (for example,
 * foo.html returns text/html
 * @param: fileName (String)
 * @return: MIME type (String), undefined for unknown MIME types
 */
function getMIMEType(fileName) {
    const ext = getExtension(fileName);
    return MIME_TYPES[ext] || null;
}

class Request {
    constructor(reqStr) {
        const [method, path] = reqStr.split(" ");
        this.method = method;
        this.path = path;
    }
}

class Response {
    static STATUS_CODES = {
        200: "OK",
        308: "Permanent Redirect",
        403: "Forbidden",
        404: "Page Not Found",
        500: "Internal Server Error"
    };

    constructor(socket, statusCode = 200, version = "HTTP/1.1") {
        this.sock = socket;
        this.statusCode = statusCode;
        this.version = version;
        this.headers = {};
        this.body = null;
    }

    setHeader(name, value) {
        this.headers[name] = value;
    }

    status(statusCode) {
        this.statusCode = statusCode;
        return this;
    }

    send(body) {
        this.body = body ?? "";

        if (!Object.hasOwn(this.headers, "Content-Type")) {
            this.headers["Content-Type"] = "text/html; charset=utf-8";
        }

        const statusCodeDesc = Response.STATUS_CODES[this.statusCode] || "Unknown";

        let headersString = "";
        for (const [name, value] of Object.entries(this.headers)) {
            headersString += `${name}: ${value}\r\n`;
        }

        this.sock.write(`${this.version} ${this.statusCode} ${statusCodeDesc}\r\n`);
        this.sock.write(`${headersString}\r\n`);
        this.sock.write(this.body);
        this.sock.end();
    }
}

class HTTPServer {
    constructor(rootDirFull, redirectMap) {
        this.rootDirFull = rootDirFull;
        this.redirectMap = redirectMap;
        this.server = net.createServer(this.handleConnection.bind(this));
    }

    listen(port, host = "localhost") {
        this.server.listen(port, host);
    }

    handleConnection(sock) {
        sock.on("data", data => this.handleRequest(sock, data));
        sock.on("error", err => console.error("Socket error:", err));
    }

    handleRequest(sock, binaryData) {
        const firstLine = binaryData.toString().split("\r\n")[0];
        const req = new Request(firstLine);
        const res = new Response(sock);

        // 移除 query string 並解碼
        let reqPath = req.path.split("?")[0];
        reqPath = decodeURIComponent(reqPath);

        // 處理根目錄的斜線規範化
        if (reqPath === "") {
            reqPath = "/";
        }

        // 1. 優先檢查是否為重定向
        if (this.redirectMap[reqPath]) {
    const target = this.redirectMap[reqPath];

    // 重新建立 res，確保 sock 存在（最保險）
    const redirectRes = new Response(sock);
    redirectRes.statusCode = 308;
    redirectRes.setHeader("Location", target);
    redirectRes.setHeader("Content-Type", "text/plain");
    redirectRes.send(`Permanent Redirect to ${target}`);

    return;
}

        // 2. 組合完整檔案系統路徑
        let fullPath = path.join(this.rootDirFull, reqPath);

        // 3. 防止目錄穿越攻擊（path traversal）
        if (!fullPath.startsWith(this.rootDirFull)) {
            res.status(403);
            res.setHeader("Content-Type", "text/plain");
            res.send("403 Forbidden - Directory traversal attempt detected");
            return;
        }

        // 4. 檢查是否存在且可讀
        fs.access(fullPath, fs.constants.F_OK | fs.constants.R_OK, (err) => {
            if (err) {
                res.status(404);
                res.setHeader("Content-Type", "text/plain");
                res.send("404 Not Found");
                return;
            }

            // 5. 取得檔案/目錄資訊
            fs.stat(fullPath, (err, stats) => {
                if (err) {
                    res.status(500);
                    res.setHeader("Content-Type", "text/plain");
                    res.send("500 Internal Server Error");
                    return;
                }

                if (stats.isFile()) {
                    this.#serveFile(fullPath, reqPath, res);
                } else if (stats.isDirectory()) {
                    this.#serveDirectory(fullPath, reqPath, res);
                } else {
                    res.status(500);
                    res.setHeader("Content-Type", "text/plain");
                    res.send("500 Not a regular file or directory");
                }
            });
        });
    }

    #serveFile(fullPath, reqPath, res) {
        const ext = getExtension(reqPath);

        // 特殊處理 Markdown 檔案
        if (ext === "md" || ext === "markdown") {
            fs.readFile(fullPath, "utf8", (err, content) => {
                if (err) {
                    res.status(500);
                    res.setHeader("Content-Type", "text/plain");
                    res.send("500 Cannot read markdown file");
                    return;
                }

                const md = new MarkdownIt({ html: true });
                const htmlBody = md.render(content);

                const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <title>${path.basename(reqPath)}</title>
</head>
<body>
${htmlBody}
</body>
</html>`;

                res.setHeader("Content-Type", "text/html; charset=utf-8");
                res.send(html);
            });
            return;
        }

        // 一般二進位或文字檔案
        fs.readFile(fullPath, (err, data) => {
            if (err) {
                res.status(500);
                res.setHeader("Content-Type", "text/plain");
                res.send("500 Cannot read file");
                return;
            }

            const mime = getMIMEType(reqPath) || "application/octet-stream";
            res.setHeader("Content-Type", mime);
            res.setHeader("Content-Length", data.length);
            res.send(data);
        });
    }

    #serveDirectory(dirPath, reqPath, res) {
        fs.readdir(dirPath, { withFileTypes: true }, (err, entries) => {
            if (err) {
                res.status(500);
                res.setHeader("Content-Type", "text/plain");
                res.send("500 Cannot read directory");
                return;
            }

            let html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <title>Index of ${reqPath || '/'}</title>
    <style>
        body { font-family: Arial, sans-serif; margin: 2rem; line-height: 1.6; }
        h1 { color: #222; }
        ul { list-style: none; padding: 0; }
        li { margin: 0.5rem 0; font-size: 1.1rem; }
        a { color: #0066cc; text-decoration: none; }
        a:hover { text-decoration: underline; }
        .dir { font-weight: bold; }
    </style>
</head>
<body>
    <h1>Index of ${reqPath || '/'}</h1>
    <ul>`;

            // 上一層連結（如果不是根目錄）
            if (reqPath && reqPath !== "/") {
                let parent = path.posix.dirname(reqPath);
                if (parent === ".") parent = "/";
                if (!parent.endsWith("/")) parent += "/";
                html += `<li><a href="${parent}">.. (Parent Directory)</a></li>`;
            }

            for (const entry of entries) {
                let name = entry.name;
                let link = name;

                if (entry.isDirectory()) {
                    link += "/";
                    name += "/";
                }

                // 避免顯示 . 开头的隐藏文件（可選）
                if (name.startsWith(".")) continue;

                html += `<li><a href="${link}">${name}</a></li>`;
            }

            html += `</ul>
</body>
</html>`;

            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.send(html);
        });
    }
}

export {
    Request,
    Response,
    HTTPServer
};