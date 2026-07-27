# 省域资源“一张图”人工智能平台原型

省域资源“一张图”人工智能平台原型。

## 本地运行

```powershell
npm run dev
```

## Mapbox 地图

本机的 `.env.local` 已配置 Mapbox 公开令牌，启动开发服务器后会自动读取，无需再次配置。

`.env.local` 已被 `.gitignore` 忽略，不会随代码提交。项目使用的是 Mapbox 公开令牌（`pk.`）；修改令牌后需要重启开发服务器。

如本机未配置 `npm`，可使用 Codex 内置 Node 运行 Next.js。
