# CloudDock 的 Developer ID 签名与 Apple 公证

本项目通过 GitHub Releases 分发通用版 DMG，使用 Apple Developer Program 会员账号和同一团队的两组凭据。只有 [Publish CloudDock](../.github/workflows/release.yml) 的 macOS 准备任务使用签名环境。普通构建、拉取请求和 Windows 打包不需要 Apple 凭据。

## 一、准备证书和公证密钥

1. 请团队的 Account Holder 申请可导出私钥的 [Developer ID Application 证书](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)。在生成证书请求的 Mac 上安装证书，打开「钥匙串访问 → 我的证书」，确认展开证书后有配对的私钥。选中证书和私钥，导出为 `.p12` 并设置非空密码。单独的 `.cer` 文件无法签名。DMG 分发用不到 Developer ID Installer 证书或 App Store 描述文件。
2. 在 [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) 打开「用户和访问 → 集成 → App Store Connect API → 团队密钥」。初次开通 API 访问由 Account Holder 申请。由 Account Holder 或 Admin 为公证单独创建一把团队密钥，使用满足公证需要的最低权限，可从 Developer 角色开始。记录 Key ID 和 Issuer ID，下载 `AuthKey_….p8` 并妥善备份。私钥仅可下载一次。详见 [Apple 团队密钥说明](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/)。

当前流程使用团队 API 密钥，无需 Apple ID、密码、App 专用密码或额外的 Team ID。Issuer ID 为团队 API 页的 UUID，和短格式的 Team ID 不同。

## 二、填写 GitHub 环境

打开[仓库的 Settings → Environments](https://github.com/xiao8Git/oss-manager/settings/environments)，选择或新建 `macos-signing`。建议将允许部署的来源限定为分支 `main` 和标签 `v*`，并限制版本标签的创建权限。需要人工审核时可设置 Required reviewers。配置方法见 [GitHub 环境说明](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)。

在 **Environment secrets** 中逐个添加以下值。私钥文件放在本机安全位置，勿提交到仓库、聊天、工单或日志。Base64 可逆，编码结果也需要保密。

| Secret | 值 |
| --- | --- |
| `MAC_CERTIFICATE_P12_BASE64` | 包含私钥的 Developer ID Application 证书包 `.p12` 的 Base64 |
| `MAC_CERTIFICATE_PASSWORD` | 导出 `.p12` 时设置的密码，按原文填写 |
| `APPLE_API_KEY_P8_BASE64` | 团队 API 私钥 `.p8` 整个文件的 Base64 |
| `APPLE_API_KEY_ID` | 团队密钥的 Key ID |
| `APPLE_API_ISSUER_ID` | 同一团队 API 页的 Issuer ID |

macOS 终端可运行下面的命令。将路径改为实际文件路径。每次执行一条，立即把剪贴板内容粘贴到对应的 Secret 后再执行下一条。完成后可执行 `pbcopy < /dev/null` 清空当前剪贴板。

```sh
base64 -i "/path/to/DeveloperID.p12" | pbcopy
base64 -i "/path/to/AuthKey_XXXXXXXXXX.p8" | pbcopy
```

在同一环境的 **Environment variables** 中添加 `MAC_SIGNING_REQUIRED`，值为 `true`，即可要求每次发布都通过签名和公证。未设置或设为 `false` 时，仅在 5 个 Secret 全部为空的情况下保留原有临时签名发布，并在任务摘要和发布说明中标明。只配置了一部分、证书无效或公证失败都会中止发布。

推送版本标签时，构建工作流会按名称向发布工作流传递这五项密钥。签名任务从 `macos-signing` 环境读取它们，无需在仓库级别重复添加。详见 [GitHub 对可复用工作流环境密钥的说明](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)。

## 三、先验证，再发布

1. 打开 [Publish CloudDock](https://github.com/xiao8Git/oss-manager/actions/workflows/release.yml)，选择 **Run workflow** 和 `main`。填写版本标签和同一提交上成功的 `main` 构建 ID。构建文件需要仍在 30 天保留期内。
2. 保持 `verify_only` 勾选。验证模式使用当前工作流和标签对应提交的版本信息，因此 `main` 升级后仍可验证旧标签。例如，原文件未过期时可用标签 `v1.1.0` 和 [构建 ID 50749906199](https://github.com/xiao8Git/oss-manager/actions/runs/50749906199)。配置完整后会向 Apple 提交 DMG，生成保留 7 天的 `CloudDock-release-*` 构建产物，不会新建或改动 Release。
3. 查看任务摘要。确认显示 Developer ID 签名、Apple 公证、票据和 Gatekeeper 检查均通过。单独看到工作流成功不能证明已公证，未配置时摘要会明确标出临时签名。
4. 正式发布时更新版本、提交并推送对应的 `v*` 标签，见 [发布新版本](../README.md#发布新版本)。已发布的版本不会自动替换。原始 Actions 测试包仍为临时签名，最终安装包以 Releases 中的 DMG 为准。

### 标签构建通过后签名失败

修好签名配置或工作流后，打开 [Build CloudDock](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml) 的 **Run workflow**，选择 `main`。填写原标签 `retry_tag` 和原标签构建的 `retry_run_id`。这会重新签名、公证并**正式发布**。两个输入留空时只运行普通构建。

仅当原标签仍指向同一提交、同一次构建的双平台任务均成功、只有签名步骤失败且发布任务跳过时，才能使用此入口。原产物须未过期，目标 Release 须不存在。工作流会复核文件校验值并强制要求签名和公证通过，沿用原标签和原始构建产物。

### 签名过程和本机复核

签名任务会先校验两个平台的原始产物，在一次性钥匙串中导入证书，将它加入运行器的钥匙串搜索列表，并用 `codesign --dryrun` 确认私钥可用。通过后开启 Hardened Runtime，签名 Electron 内嵌组件、应用和磁盘映像，再恢复原搜索列表。按 [Apple 分发指南](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution)，只提交最外层 DMG。Apple 返回 `Accepted` 后，任务会附加并验证公证票据、检查 Gatekeeper、重新生成校验值。写入 Releases 的任务独立运行，不接收 Apple 私钥。

如需在本机复核，下载正式 DMG 和同版 `SHA256SUMS.txt`，在下载目录中执行以下命令，确保通配符只匹配目标文件。

```sh
xcrun stapler validate CloudDock-*-mac-universal.dmg
spctl --assess --type open --context context:primary-signature --verbose=4 CloudDock-*-mac-universal.dmg
shasum -a 256 CloudDock-*-mac-universal.dmg
```
