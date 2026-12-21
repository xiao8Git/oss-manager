# Windows 便携版签名

CloudDock 使用 [SignPath Foundation 开源项目方案](https://signpath.org/apply)。请先阅读[行为准则](https://signpath.org/terms)和项目的 [Code signing policy](../README.md#code-signing-policy)。只有申请获批、完成配置并通过实际验签后，发布说明才会标记为已签名。

## 配置 SignPath

1. 为 GitHub 和 SignPath 账号启用多因素认证。使用仓库拥有者身份申请。在 SignPath 中将项目关联到 GitHub.com 可信构建系统，限定仓库为 `xiao8Git/oss-manager`，并按[官方接入说明](https://docs.signpath.io/trusted-build-systems/github)为审计安装 GitHub App，仅授权此仓库。
2. 让专用 CI 账号仅能为本项目的签名策略提交请求。维护者单独负责人工批准。限制允许的工作流和来源，正式发布使用 `.github/workflows/build.yml` 的版本标签，首次试签需允许从 `main` 手动构建。
3. 使用基金会分配的签名策略，启用时间戳。只签发给用户的便携版 EXE，不对 Electron 等第三方程序重新签名。对应的 GitHub Artifact 是 ZIP，根目录只有一个 EXE。以下配置要求文件名、产品名和产品版本同时匹配。`version` 由工作流从 `package.json` 读取，不含 `v` 前缀。参见 [SignPath 元数据限制](https://docs.signpath.io/artifact-configuration/examples)。

```xml
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters>
    <parameter name="version" required="true" />
  </parameters>
  <zip-file>
    <pe-file path="CloudDock-${version}-win-x64.exe" product-name="CloudDock" product-version="${version}">
      <authenticode-sign />
    </pe-file>
  </zip-file>
</artifact-configuration>
```

## 配置 GitHub Actions

在仓库的 **Settings → Environments** 创建 `windows-signing`，部署来源只允许分支 `main` 和标签 `v*`。限制谁可修改工作流、推送标签和批准签名。不要把令牌放进源码、仓库变量、日志或聊天记录。

| 位置 | 名称 | 值 |
| --- | --- | --- |
| Environment secret | `SIGNPATH_API_TOKEN` | 仅具有提交权限的 SignPath API 令牌 |
| Environment variable | `SIGNPATH_ORGANIZATION_ID` | SignPath 组织 ID |
| Environment variable | `SIGNPATH_PROJECT_SLUG` | 项目标识 |
| Environment variable | `SIGNPATH_SIGNING_POLICY_SLUG` | 人工审批的签名策略标识 |
| Environment variable | `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` | 可选，使用默认产物配置时省略 |
| **Repository variable** | `SIGNPATH_ENABLED` | 试签成功后在 **Settings → Secrets and variables → Actions → Variables** 设为 `true` |

开关须配置在仓库级。未设置或为 `false` 时，正式发布沿用未签名的 Windows 包并明确标注。设为 `true` 后，缺少配置、请求被拒、超时、签名无效或签名包缺失都会阻止发布。签名任务只读取 Actions 和仓库内容，不接触 Apple 凭据或 Release 写入权限。

## 先试签，再发布

1. 在 [Build CloudDock](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml) 选择 **Run workflow → main**。仅勾选 `verify_windows`，两个 `retry_*` 字段留空。此操作会发起真实的签名申请，但不会创建标签或 Release。
2. 两个平台均测试通过后，任务会校验当前运行的 Windows 文件及哈希，仅上传最终的便携版 EXE 供签名。在 SignPath 核对仓库、提交、版本、工作流和文件名后，手动批准本次请求。工作流最多等待 60 分钟。
3. 检查 `Sign Windows with SignPath` 任务和 `CloudDock-windows-signed` 产物。工作流要求产品名、版本、有效的 Authenticode 签名、发布者 `SignPath Foundation` 和时间戳均匹配。原始 `CloudDock-windows-x64` 构建包仍未签名。
4. 试签成功后开启仓库变量，按[发布新版本](../README.md#发布新版本)推送版本标签。维护者仍须逐次审批。正式发布使用验签后的 EXE 和最终 DMG 重新生成 `SHA256SUMS.txt`。

Windows 签名失败时，在原标签运行中重试失败的任务，重新核对签名请求。只有 Mac 签名失败时可按[补发说明](macos-signing.md#标签构建通过后签名失败)复用同一次标签构建的 Windows 签名包。旧的 `Publish CloudDock → verify_only` 入口用于历史构建及 Mac 公证验证，不向 SignPath 发送旧文件。

## 下载后复核

在只含一个目标 EXE 的下载目录中打开 PowerShell，检查状态为 `Valid`、签名者为 `SignPath Foundation`、时间戳证书存在，并将文件哈希与同版校验清单核对。

```powershell
$file = Get-Item .\CloudDock-*-win-x64.exe
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
$signature | Format-List Status, SignatureType, SignerCertificate, TimeStamperCertificate
Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName
```
