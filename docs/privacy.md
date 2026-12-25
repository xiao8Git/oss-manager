# CloudDock 隐私政策与卸载说明

## Privacy policy

CloudDock is a local object storage client. It has no project-operated analytics or account service. The local workspace works offline. When you connect to storage, the client communicates with the provider, endpoint or domain you choose. Requests can contain authentication data, bucket names, object keys, file contents and access policies. Those services apply their own privacy and retention policies.

Desktop credentials are kept in memory by default. If you choose to remember them, the desktop app encrypts the saved connection with Electron safeStorage. Local files, bookmarks and preferences are not encrypted by CloudDock. To uninstall, quit the app and remove the portable EXE or macOS app. Back up any local files before removing the data directories listed below. Removing the app does not delete cloud objects.

## 本机保存的内容

CloudDock 无需注册，项目不运营遥测、广告或账号服务器。本地工作区可离线使用。桌面版和浏览器版的本机服务均只监听 `127.0.0.1`。不要将浏览器版端口转发给其他人。

| 模式 | 默认数据位置 | 保存内容 |
| --- | --- | --- |
| Windows 便携版 | `%APPDATA%\CloudDock\storage` | 本地对象、索引、收藏、偏好、上次位置，以及用户选择记住的连接 |
| macOS 桌面版 | `~/Library/Application Support/CloudDock/storage` | 与 Windows 版相同 |
| 本机浏览器版 | `~/.clouddock/web`，可用 `CLOUDDOCK_HOME` 更改 | 本地对象和索引。收藏和偏好使用浏览器站点存储 |

访问密钥默认仅在服务运行期间使用。桌面版仅在你选择记住密钥时，用 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) 加密连接并写入 `connections.json`。本地文件、索引和偏好没有应用层加密。删除连接会移除相应的保存记录。已复制的链接、系统备份和另存的下载文件需要单独处理。

## 对外通信

- 从 1.5.0 起，Windows 便携版和 Mac 桌面版默认在启动后和持续运行每 24 小时向 GitHub 查询最新正式版。可在「偏好设置 → 软件更新」关闭自动检查。浏览器版和源码开发模式仅在手动检查时查询。检查和下载不会发送存储连接、密钥、桶名、文件名或对象数据。GitHub 可看到网络地址和客户端请求头。
- 点「一键更新」后才会下载校验清单和安装包。程序在应用所在目录建立临时更新目录，完成后清理。Windows 还在用户数据目录（通常为 `%APPDATA%\CloudDock`）保留用于替换便携版的 `CloudDock.Update.exe`。卸载时可一并删除。若更新中断，请先确认当前程序可以启动，再处理残留更新目录中的旧版备份。

- 测试连接、浏览、传输和权限管理会向所选服务发送请求。服务端可能记录 IP 地址、访问密钥 ID、请求签名、临时令牌、资源名称、操作时间等。请核对自定义 Endpoint 和域名，优先使用 HTTPS。
- 访问权限、对象数据和日志由服务商或自建服务运营方按其政策和你的配置处理。参阅[阿里云](https://terms.aliyun.com/legal-agreement/terms/suit_bu1_ali_cloud/suit_bu1_ali_cloud201902141711_54837.html)、[腾讯云](https://cloud.tencent.com/document/product/301/11470)、[华为云](https://www.huaweicloud.com/declaration/sa_prp.html)、[天翼云](https://www.ctyun.cn/portal/protocol/10139040)和 [AWS](https://aws.amazon.com/privacy/) 的隐私声明。使用京东云、MinIO 或其他 S3 兼容服务时，请查阅所选服务或部署方提供的隐私条款。
- 打开分享链接会让浏览器访问链接中的域名。签名链接在失效前可能允许持有者读取对象。不要在公共问题、日志或截图中公开密钥、令牌、私有路径或签名链接。
- 检查和下载更新时适用 [GitHub 隐私声明](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)。操作系统或浏览器可能按自身设置联网验证签名、证书和下载信誉。SignPath 和 Apple 的签名或公证流程只在发布环节处理构建产物。

## 退出、卸载与清理

1. 等待传输结束。退出 Windows 程序，在 Mac 按 `⌘Q`，或停止本机 Web 服务进程。关闭浏览器标签页不会停止服务。
2. 删除 Windows 便携版 EXE，或将 `CloudDock.app` 从「应用程序」移到废纸篓。从源码运行时可删除不再需要的项目副本。
3. 如需彻底清除本机数据，先备份本地工作区，再删除上表中对应的数据目录，并按需清除浏览器的本机站点数据和另存的文件。此操作不会删除云端对象或撤销已授权的密钥。需要撤销时请在相应服务商的控制台处理。

如有隐私问题，可在[项目仓库](https://github.com/xiao8Git/oss-manager/issues)提交脱敏后的说明。
