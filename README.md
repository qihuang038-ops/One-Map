# 省域资源“一张图”人工智能平台

本项目采用前后端分离架构。前端负责地图框选、任务交互和 GeoJSON 结果展示；后端负责校验请求、调用 SAM3 文字分割服务，并统一处理异常响应。

## 技术栈

- 前端：Next.js 16、React 19、TypeScript、Mapbox GL、React Flow
- 后端：Spring Boot 4、Java 17、Maven Wrapper
- 模型服务：SAMGeo API、SAM3 `facebook/sam3`

## 项目结构

```text
one-map-platform/
├── frontend/   # Next.js 前端工程
├── backend/    # Spring Boot 后端工程
├── .editorconfig
└── README.md
```

## 环境要求

拉取代码前，请确认本机已安装：

- Git
- Node.js `20.9` 或更高版本
- npm `10` 或更高版本
- Java 17

后端已包含 Maven Wrapper，不需要单独安装 Maven。可通过以下命令检查环境：

```powershell
git --version
node --version
npm --version
java -version
```

## 拉取代码

```powershell
git clone <仓库地址>
cd <仓库目录>
```

## 配置前端

进入前端目录并根据示例创建本地环境文件：

```powershell
cd frontend
Copy-Item .env.example .env.local
```

编辑 `frontend/.env.local`：

```dotenv
# Mapbox 浏览器端公开令牌，只能使用 pk. 开头的令牌。
NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=pk.your_public_mapbox_token_here

# Spring Boot 后端地址，必须与后端实际监听端口一致。
NEXT_PUBLIC_API_BASE_URL=http://localhost:8080
```

`.env.local` 已被 Git 忽略。请勿提交 Mapbox 令牌、私密令牌或其他服务凭据。

## 配置后端

后端默认连接已部署的 SAM3 服务：

```text
http://223.2.44.94:8000
```

通常无需修改配置。如需覆盖，可在启动前设置环境变量：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SERVER_PORT` | 配置文件当前值为 `9002` | 后端监听端口；推荐本项目本地开发使用 `8080` |
| `SAM3_BASE_URL` | `http://223.2.44.94:8000` | SAMGeo 服务地址 |
| `SAM3_MODEL_ID` | `facebook/sam3` | SAM3 模型标识 |
| `SAM3_BACKEND` | `meta` | SAM3 推理后端 |
| `SAM3_PROMPT` | `耕地` | 首次调用的文字提示 |
| `SAM3_FALLBACK_PROMPT` | `farmland` | 中文提示无结果时的英文回退提示 |
| `SAM3_CONFIDENCE_THRESHOLD` | `0.5` | 识别置信度阈值 |

## Windows 启动

前后端需要分别运行，请打开两个 PowerShell 终端。

终端一：启动后端。

```powershell
cd backend
$env:SERVER_PORT="8080"
.\mvnw.cmd spring-boot:run
```

终端二：安装依赖并启动前端。

```powershell
cd frontend
npm ci
npm run dev
```

## macOS 或 Linux 启动

终端一：

```bash
cd backend
chmod +x mvnw
SERVER_PORT=8080 ./mvnw spring-boot:run
```

终端二：

```bash
cd frontend
npm ci
npm run dev
```

## 访问与验证

服务启动后访问：

- 前端页面：`http://localhost:4273`
- 后端健康检查：`http://localhost:8080/actuator/health`

健康检查应返回：

```json
{"groups":["liveness","readiness"],"status":"UP"}
```

## 耕地识别流程

1. 进入任务处理页面。
2. 点击智能体执行区域的“运行”。
3. 在地图上拖拽框选识别范围。
4. 前端截取框选影像并提交给 Spring Boot 后端。
5. 后端以“耕地”文字提示调用 SAM3 `/segment/text`，请求 GeoJSON 输出。
6. 前端将返回的像素坐标转换为经纬度，并显示 AOI、耕地矢量面、边线和面积标签。
7. 点击地图上的“取消”可清除本次识别结果。

## 构建与测试

前端生产构建：

```powershell
cd frontend
npm run build
```

后端测试：

```powershell
cd backend
.\mvnw.cmd clean test
```

## 常见问题

### 前端提示无法连接后端

确认后端端口与 `NEXT_PUBLIC_API_BASE_URL` 完全一致。修改 `.env.local` 后需要重启前端开发服务器。

### 后端端口被占用

更换端口并同步修改前端地址，例如：

```powershell
$env:SERVER_PORT="8081"
.\mvnw.cmd spring-boot:run
```

```dotenv
NEXT_PUBLIC_API_BASE_URL=http://localhost:8081
```

### 地图无法加载

确认 `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` 使用 `pk.` 开头的 Mapbox 公开令牌，并在 Mapbox 控制台允许本地地址。

### SAM3 未识别到耕地

确认 `http://223.2.44.94:8000/health` 可访问，并尝试扩大框选范围或选择耕地特征更清晰的高分辨率区域。

### 修改配置后没有生效

Next.js 环境变量和 Spring Boot 环境变量均在进程启动时读取。修改后请停止并重新启动对应服务。
