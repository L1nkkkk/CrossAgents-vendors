# CrossAgents Vendors（官方独立厂商源）

本仓库是 [CrossAgents](https://github.com/L1nkkkk/CrossAgents) 的独立厂商适配与热修补源，客户端默认内置其索引地址与 Minisign 公钥（Key ID `ED01753B7DF863F8`）：

- **索引地址**：`https://raw.githubusercontent.com/L1nkkkk/CrossAgents-vendors/main/index.json`
- **国内镜像**：`https://cdn.jsdelivr.net/gh/L1nkkkk/CrossAgents-vendors@main/index.json`
- **签名文件**：`index.json.sig`（Minisign Ed25519，与 CrossAgents Tauri 更新器共用签名密钥对）

---

## 目录结构

```text
CrossAgents-vendors/
├── index.json                      # 由 scripts/build-index.mjs 自动生成
├── index.json.sig                  # Minisign Ed25519 签名
├── scripts/
│   └── build-index.mjs             # 扫描 vendors/* 计算 SHA-256、生成 index.json 并签名
├── sdk/
│   ├── account-adapter-template.mjs  # 外部账号适配器极简模板
│   └── driver-rpc-template.mjs       # 外部 stdio driver-rpc 极简模板
└── vendors/
    └── <slug>/
        ├── vendor.json             # 目录清单元数据（不会安装到客户端）
        ├── plugin.toml             # CrossAgents 插件描述文件（必需）
        └── ...                     # 可选：account-adapter.mjs / driver.mjs 等脚本
```

---

## 一、对内置厂商做热修补（`kind: "overlay"`）

当某个内置厂商变更了网关域名、CLI 安装路径、默认模型列表、推理档位或支持版本范围时，无需发版主程序：

1. 在 `vendors/<builtin-name>/` 下新建或更新 `vendor.json` 与 `plugin.toml`（只需写需要覆盖的字段，例如 `api_host`、`[models]`、`[locate]`、`verified`）。
2. 运行生成与签名脚本：
   ```bash
   node scripts/build-index.mjs
   ```
3. 提交并推送 `main`。用户在 CrossAgents「设置 → 智能体 → 厂商源与热修补」点击 **同步厂商源 → 应用热修 / 更新** 即可即时生效。

---

## 二、接入全新外部厂商（`kind: "vendor"`）

1. 在 `vendors/<new-vendor>/` 下准备：
   - `vendor.json`：声明 `version`、`display_name`、`description`、`kind: "vendor"`、`min_hub_version`。
   - `plugin.toml`：
     - **支持 ACP 的 CLI**：写 `protocol = "acp"`、`command = [...]`、`[models]`、`[install]` 即可。
     - **自有协议 CLI**：写 `protocol = "driver-rpc"`、`command = ["node", "driver.mjs"]`，可基于 `sdk/driver-rpc-template.mjs` 实现。
     - **需要账号状态 / 模型列表 / 配额 / 登录**：增加 `account_adapter = ["node", "account-adapter.mjs"]`（或 `[account]` 表），可基于 `sdk/account-adapter-template.mjs` 实现。
2. 运行 `node scripts/build-index.mjs` 重新生成 `index.json` 与 `index.json.sig` 并推送 `main`。

---

## 三、签名与密钥说明

`scripts/build-index.mjs` 默认读取 `~/.tauri/crossagents.key`（也可通过环境变量 `TAURI_SIGNING_PRIVATE_KEY` 传入，若有密码则设置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）：

- `node scripts/build-index.mjs`：重新计算所有文件 SHA-256、生成 `index.json` 并签出 `index.json.sig`。
- `node scripts/build-index.mjs --no-sign`：仅生成 `index.json`（适合第三方自建未签名源或本地 PR 校验）。
