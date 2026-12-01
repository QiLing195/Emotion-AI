# 道·AI V3.1 前后端合并、全量联调与腾讯云 4C8G 部署手册

## 一、前后端零冲突合并清单（合入 Codex `v3.1-m5` 仓库）

前端已将全部 V3.1 类型与契约辅助函数独立在 `src/services/daoV31Types.ts`，**绝不触碰**后端冻结目录 `src/contracts/dao-v31/`、`src/dao-v31/` 与 `server.ts`。

将 AI Studio 工作区中的以下 **13 个前端文件** + **deploy 目录** 覆盖/拷入你的本地 `E:\Emotion-AI` 仓库：

1. `src/App.tsx`（含「道·AI V3.1 / 既有工作台」双套件切换，保留全部 6 个既有页面）
2. `src/services/daoV31Types.ts`
3. `src/services/daoClientCache.ts`
4. `src/services/daoV31Client.ts`
5. `src/services/daoM1Smoke.ts`
6. `src/services/daoV31Client.test.ts`
7. `src/components/dao/daoLabels.ts`
8. `src/components/dao/DaoScopeModal.tsx`
9. `src/components/dao/DaoV31Console.tsx`
10. `src/components/dao/DaoCompanionView.tsx`
11. `src/components/dao/DaoGovernanceView.tsx`
12. `src/components/dao/DaoProfileView.tsx`
13. `src/components/dao/DaoTasksView.tsx`
14. `src/components/dao/DaoLabView.tsx`
15. `deploy/nginx-dao-v31.conf`、`deploy/dao-ai.service`

> **严禁覆盖**：`server.ts`、`src/contracts/dao-v31/*`、`src/dao-v31/*`、`package.json`、`docs/dao-v31/*` 一律以 Codex `v3.1-m5` 为准。

---

## 二、本机合并后一键验证（Windows PowerShell · Node 22.20+）

合并后先跑全量回归（预计 34 个测试文件 / 172 项测试全绿 + 类型检查 + 生产构建）：

```powershell
npm.cmd test
npm.cmd run lint
npm.cmd run build
```

然后启动同源服务并签发短期开发令牌（15 分钟）：

```powershell
$env:DAO_OWNER_ID = 'local-owner'
$env:DAO_SESSION_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
# 如需联调真实 DeepSeek 聊天回复，再设置：
# $env:DEEPSEEK_API_KEY = '你的密钥'
node src/dao-v31/sessionAuth.ts prod local-character local-session 900
npm.cmd run dev
```

打开浏览器访问 `http://localhost:3000`：
1. 点击右上角 **「连接与作用域」**；
2. 点击 **「填入 M1 本地联调默认作用域」**（自动切换为 `直连 /api/dao`、`prod / local-character / local-session`）；
3. 粘贴终端打印的短期令牌（仅存浏览器内存，不落盘），点击 **「保存并重连作用域」**；
4. 重新点开「连接与作用域」，点击 **「一键 V3.1 联通自检 (M1–M5)」**，观察 11 步实机全链路全部变绿（涵盖健康检查、SQLite schema v6、授权、手动录入、观察、血缘、快照/事件/备份、任务与账本、Shadow、U0–U4 画像、State Replay 零副作用与 Obsidian 七分区导出）。

---

## 三、腾讯云 4C8G 生产部署步骤（Ubuntu 22.04/24.04 + Node 22）

1. **安装 Node 22 LTS 与 Nginx**：
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs nginx
   node -v   # 确认 v22.20+ 且支持 node:sqlite
   ```

2. **拉取合并后的 GitHub 仓库并构建**：
   ```bash
   sudo mkdir -p /opt/emotion-ai
   sudo chown $USER:$USER /opt/emotion-ai
   git clone <你的仓库地址> /opt/emotion-ai
   cd /opt/emotion-ai
   npm ci
   npm run build
   ```

3. **配置私有密钥与独立 SQLite 数据目录（不放代码目录内）**：
   ```bash
   sudo useradd -r -s /usr/sbin/nologin daoai || true
   sudo mkdir -p /var/lib/dao-ai/db /etc/dao-ai
   sudo chown -R daoai:daoai /var/lib/dao-ai /opt/emotion-ai
   sudo chmod 700 /etc/dao-ai
   ```
   创建 `/etc/dao-ai/dao.env`（`sudo chmod 600 /etc/dao-ai/dao.env`）：
   ```env
   NODE_ENV=production
   PORT=3000
   DAO_OWNER_ID=your-owner-id
   DAO_SESSION_SECRET=<32字节随机hex>
   DAO_DB_DIR=/var/lib/dao-ai/db
   DEEPSEEK_API_KEY=<可选：DeepSeek密钥>
   ```

4. **启用 systemd 服务与 Nginx 双通道 SSE 代理**：
   ```bash
   sudo cp /opt/emotion-ai/deploy/dao-ai.service /etc/systemd/system/dao-ai.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now dao-ai
   sudo systemctl status dao-ai

   sudo cp /opt/emotion-ai/deploy/nginx-dao-v31.conf /etc/nginx/sites-available/dao-v31.conf
   sudo ln -sf /etc/nginx/sites-available/dao-v31.conf /etc/nginx/sites-enabled/dao-v31.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```

5. **验证生产 SSE 穿透与 HTTPS**：
   - 使用 `certbot --nginx -d your-domain.example.com` 开启 HTTPS（强制 TLS 保护 Bearer 令牌与隐私数据）。
   - 用 `curl -N -H "Authorization: Bearer <token>" -H "X-Dao-Env: prod" -H "X-Dao-Character-Id: local-character" -H "X-Dao-Session-Id: local-session" https://your-domain.example.com/api/dao/stream` 确认立刻收到 `: connected` 且每 25 秒收到 `: ping` 心跳帧。
   - 腾讯云安全组仅开放 `80` / `443`（以及你限 IP 的 `22`），**禁止**公网直接暴露 `3000` 端口。
