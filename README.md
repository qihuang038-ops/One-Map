# One Map Prototype

省域资源“一张图”人工智能平台原型。

## 本地运行

```powershell
npm run dev
```

## Mapbox 配置

复制 `.env.example` 为 `.env.local`，然后填写浏览器端公开令牌：

```dotenv
NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=pk.your_public_mapbox_token_here
```

`.env.local` 已被 `.gitignore` 忽略，不会随代码提交。`NEXT_PUBLIC_` 变量会进入浏览器包，因此请使用 Mapbox public token（`pk.`），并在 Mapbox 控制台限制允许的 URL 和最小权限；不要在这里使用 secret token（`sk.`）。修改令牌后需要重启开发服务器。

如本机未配置 `npm`，可使用 Codex 内置 Node 运行 Next.js。
