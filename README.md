# AppBox 私库 · 手机端外壳

这是一个**公开的静态外壳**：只包含页面、样式、脚本和图标，**不包含任何私库程序、文件名或令牌**。

配套的数据仓库是一个 **private** GitHub 仓库。手机第一次打开这个页面时，输入一个 fine-grained 只读令牌，外壳通过 GitHub API 读取私有仓库里的 `data/apps.json` 和程序包，缓存到本机；之后断网也能打开。

## 使用

1. 手机浏览器打开部署地址（GitHub Pages / 任意静态托管）。
2. 填 GitHub 用户名、私有仓库名、只读令牌。
3. 同步后，用浏览器菜单「安装应用 / 添加到主屏幕」。
4. 网页程序第一次打开会自动缓存；APK 点「下载 APK」时才拉取。

只读令牌建议：

- Fine-grained token
- Repository access：只选私库仓库
- Permissions → Contents：**Read-only**
- 设置有效期，随时可撤销

令牌只保存在当前浏览器的 `localStorage`，只发往 `api.github.com`。

## 原理

- `assets/app.js` 负责路由、GitHub API、同步、缓存和详情页。
- `assets/sw.js` 缓存外壳；网页程序解压后的文件放在 `Cache Storage`，通过 `/__box/apps/<id>/…` 由 Service Worker 返回。
- APK 存在私有仓库；大于 95MB 的文件在数据侧切成 40MB 分片，前端下载后拼成一个 Blob。
- JSZip 用于在浏览器里解压网页包（`assets/vendor/jszip.min.js`，MIT）。

## 开发

- 修改外壳资源后，**必须**把 `sw.js` 里的 `SHELL_CACHE` 和 `CACHE_TAG` 一起加一。安装新 Worker 时会带 `?__sw=` 参数绕过旧缓存；在线时外壳资源走网络优先，离线回退到缓存。
- 外壳是纯静态的，可以直接部署到 GitHub Pages、Cloudflare Pages 或任意 HTTPS 静态托管。
- 页面里的默认仓库是 `feifeigongzhu123/AppBoxPrivate`，可以在 `assets/app.js` 的 `DEFAULTS` 里改。

## 隐私

- 本仓库是公开的，但只有外壳代码；没有令牌、没有程序列表、没有文件名。
- 私有仓库和其中的程序仍然只有 GitHub 账号本人能读。
- 网页程序与外壳同源运行，会共享浏览器存储；只添加自己信任的程序。

## 限制

- 网页程序必须是相对路径的纯静态站；依赖后端、登录、绝对路径 `/...` 或跨域资源的程序离线打不开。
- iPhone 可以安装 PWA，但不能安装 APK。
- 浏览器存储有配额，APK 太大可能缓存失败。
