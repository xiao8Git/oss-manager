# CloudDock 多云对象存储管理器

[![Build CloudDock](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

CloudDock 提供 macOS 通用版（Apple 芯片和 Intel）、Windows x64 便携版和本机浏览器版。界面参考 [ossbrowser 2.0](https://help.aliyun.com/zh/oss/user-guide/ossbrowser) 的操作习惯，左侧切换账号、收藏和存储桶，右侧浏览对象，顶部查看连接和传输任务。

![CloudDock 文件浏览](docs/browser.png)

## 下载安装

[CloudDock v1.1.1](https://github.com/xiao8Git/oss-manager/releases/tag/v1.1.1) 修复了天翼云 OOS 大目录分页问题，支持跨页递归搜索文件名，新增桶和对象的 ACL 权限表、JSON 编辑器及独立的桶策略编辑器。

| 系统 | v1.1.1 下载 | 安装与启动 |
| --- | --- | --- |
| macOS 13 或更高版本 | [通用版 DMG](https://github.com/xiao8Git/oss-manager/releases/download/v1.1.1/CloudDock-1.1.1-mac-universal.dmg) | 打开 DMG，将 `CloudDock.app` 拖到「应用程序」，推出磁盘映像后从「应用程序」启动。Apple 芯片和 Intel 共用同一个安装包 |
| Windows x64 | [便携版 EXE](https://github.com/xiao8Git/oss-manager/releases/download/v1.1.1/CloudDock-1.1.1-win-x64.exe) | 双击 EXE。首次启动会解压到临时目录。便携版未签名，Windows 可能提示发布者未知 |

**Mac 版已通过 Developer ID 签名和 Apple 公证。** 安装时请从 [GitHub Releases](https://github.com/xiao8Git/oss-manager/releases/latest) 下载正式版。GitHub Actions 的普通 Mac 测试包使用临时签名。

[下载源码 ZIP](https://github.com/xiao8Git/oss-manager/releases/download/v1.1.1/CloudDock-1.1.1-source.zip) · [下载 SHA256SUMS.txt](https://github.com/xiao8Git/oss-manager/releases/download/v1.1.1/SHA256SUMS.txt) · [核对下载文件](#核对下载文件) · [Code signing policy](#code-signing-policy) · [隐私政策与卸载](docs/privacy.md)

在 Mac 上，按 `⌘N` 新建连接，按 `⌘,` 打开偏好设置。点红色关闭按钮或按 `⌘W` 会隐藏窗口，传输和本次会话继续保留。点 Dock 图标或选择「窗口 → 显示主窗口」即可恢复。按 `⌘Q` 退出应用并结束会话。有任务正在传输时，应用会先询问是否退出。

### Code signing policy

**v1.1.1 的 Windows 便携版未签名。** 项目正在申请 SignPath Foundation 开源项目签名服务。以下声明仅适用于发布说明中明确标为已通过该服务签名的 Windows 便携版 EXE。

> Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- Authors, reviewers and signing approvers — [xiao8Git](https://github.com/xiao8Git). External contributions require maintainer review. GitHub and SignPath accounts must use multi-factor authentication.
- The maintainer checks the source commit, GitHub Actions run and portable EXE before manually approving each signing request. The workflow verifies the publisher, Authenticode signature and timestamp before release.
- [Privacy policy and uninstallation](docs/privacy.md) · [Windows 签名配置](docs/windows-signing.md) · [macOS 签名与公证](docs/macos-signing.md)

## 第一次使用

1. 默认打开**本地工作区**。示例文件在本机，可以试用预览、编辑、拖放、复制、重命名和打包下载。这里的修改会保留。没有云账号也可以操作。
2. 点击右上角**新建连接**，选择服务商，填写连接名称、Region 和访问密钥。建议给不同账号起容易区分的名字，例如“生产只读”和“开发素材”。
3. 填写该服务的 API Endpoint，或使用界面提示的默认地址。自定义地址只填协议、主机名、端口，不要附带目录、控制台页面或查询参数。优先选用 HTTPS。
4. 如果账号只能访问特定桶，直接填**指定存储桶**。还可以将起始目录限制为 `assets/images/` 等前缀。使用临时凭证时，在**高级选项**填写 Security Token。
5. 建议首次勾选**只读模式**，先点**测试连接**，再点**保存并连接**。测试和保存都会核验列桶或列目录权限。不会通过写入文件来试探权限。
6. 点击左上角当前连接名称切换账号，也可以在**连接管理**中编辑、移除或增加同一服务商的多个连接。移除连接不会删除云端数据。

[查看连接管理界面](docs/connections.png) · [查看新建连接表单](docs/add-connection.png) · [查看图片预览](docs/preview.png)

## 服务商配置

表中地址是程序的示例值。请以桶所属地域和自己控制台中的 API 域名为准。地域支持手动输入，默认值不会限制可用区域。

| 服务 | 接入方式 | Region 示例 | Endpoint 示例与提示 |
| --- | --- | --- | --- |
| [阿里云 OSS](https://help.aliyun.com/en/oss/developer-reference/getting-started-with-oss-sdk-for-node-js) | 阿里云 SDK，OSS V4 | `cn-hangzhou` | `https://oss-cn-hangzhou.aliyuncs.com`，支持指定桶的 CNAME |
| [腾讯云 COS](https://intl.cloud.tencent.com/zh/document/api/436/8291) | 腾讯云 SDK | `ap-guangzhou` | `https://cos.ap-guangzhou.myqcloud.com`，桶名须带 APPID，如 `example-1250000000` |
| [华为云 OBS](https://support.huaweicloud.com/sdk-nodejs-devg-obs/obs_29_0202.html) | 华为云 SDK | `cn-north-4` | `https://obs.cn-north-4.myhuaweicloud.com` |
| [京东云 OSS](https://docs.jdcloud.com/cn/object-storage-service/api/overview) | S3 兼容 API，V4 签名 | `cn-north-1` | `https://s3.cn-north-1.jdcloud-oss.com`，请核对 S3 域名 |
| [天翼云 OOS](https://www.ctyun.cn/document/10066310/10716876) | S3 兼容 API，V4 签名 | `cn` | `https://oos-cn.ctyunapi.cn`，资源池需支持 [V4 签名](https://www.ctyun.cn/document/10026693/10027129) |
| AWS S3 | AWS SDK for JavaScript v3 | `us-east-1` | 通常留空，由 SDK 按地域选择地址 |
| MinIO | S3 兼容 API，默认路径风格 | `us-east-1` | `http://127.0.0.1:9000`，请换成实际的 S3 API 地址 |
| 其他兼容 S3 | S3 V4，可选 Path Style 和列表版本 | `us-east-1` 或 `auto` | 必填。按服务配置，例如 Ceph RGW 或 Cloudflare R2 |

**地址与兼容性**

- 多地域账号优先留空 Endpoint，使用内置地域规则。填写自定义地址后，访问会固定到该地址。不同的专网、网关或资源池可各建一个连接。
- 阿里云和腾讯云的高级选项 CNAME 仅用于让**管理请求**也走桶绑定域名，须同时指定桶名。如果只是想通过自己的域名访问文件，保留原有连接，在桶内设置[自定义域名](#自定义域名和签名地址)即可。
- 路径风格会把桶名放在主机名后的路径中，适合使用 IP、端口或无泛域名解析的自建服务。关闭后依赖服务的域名规则和证书。
- 京东云、天翼云预设使用 ListObjects V1。其余 S3 连接默认使用 V2。此开关只改变列举对象的 API 版本。S3 签名始终使用 V4，仅支持签名 V2 的服务暂不可用。
- 读写都受云端权限和服务实现限制。只读模式由本机服务执行，限制当前连接的写入和删除。读取、下载、生成临时读取链接和复制到其他可写连接仍可使用。它不能替代云端 IAM 授权。

## 常用操作

主分支的 1.5.0 构建新增[更新提醒和一键更新](#更新提醒和一键更新)，并支持[修改单个对象的内容类型](#修改对象内容类型)。可从 [GitHub Actions 主分支构建](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml?query=branch%3Amain) 下载测试包。上方的正式版下载仍指向 v1.1.1。

| 操作 | 使用方法 |
| --- | --- |
| 浏览 | 单击文件名或双击行。点击面包屑跳转，使用星标收藏常用路径。可切换列表、网格和紧凑模式 |
| 选择 | 勾选多项，按住 Shift 连选，按住 Ctrl（Mac 上为 ⌘）点选多项。列标题排序和全选仅作用于当前页 |
| 查找 | 在当前目录按前缀查找，区分大小写。选择“递归列出子目录”后，可按文件名前缀查找任意层级的文件，或用带 `/` 的相对路径前缀缩小范围 |
| 上传 | 拖入文件、文件夹，或从上传按钮选择。保留文件相对路径。空目录可使用“新建文件夹”创建 |
| 下载 | 单个文件保留原文件名，多个文件或文件夹打包成 ZIP。桌面版弹出系统保存窗口，浏览器版使用浏览器下载 |
| 传输任务 | 查看进度和速度，取消任务或重试失败项。偏好设置可调节同时执行的任务数，范围为 1 至 5 |
| 对象管理 | 右键或打开行尾菜单，查看详情、复制路径、复制到、移动到、重命名或删除。目录操作包含所有子对象 |
| 对象属性 | 右键单个文件，选择[“HTTP 头与元数据”](#对象头信息与元数据)。可筛选、复制和刷新，只读连接也能查看 |
| 内容类型 | 右键单个文件，选择[“修改内容类型”](#修改对象内容类型)，也可从对象详情进入 |
| 分享 | 在文件菜单选择“获取访问地址”或“获取签名地址”。可选择桶的自定义域名、复制链接或在浏览器打开 |
| 权限 | 在桶操作菜单选择“桶 ACL”或“桶策略 JSON”，右键单个文件选择“对象 ACL”。ACL 可切换权限表或 JSON 视图 |
| 存储桶 | 点击侧栏“存储桶”标题进入桶列表。未限定单桶的可写连接可以新建桶，删除空桶需输入完整桶名 |

### 更新提醒和一键更新

从 1.5.0 起，Windows x64 便携版和 macOS Universal 桌面版会在启动后检查一次 [GitHub 最新正式版](https://github.com/xiao8Git/oss-manager/releases/latest)，持续运行时每天再检查一次。旧版用户需要先手动安装一次带更新功能的版本。普通 Actions 构建、草稿、预发布版、同版本和更低版本都不会触发升级。

- **手动检查**　打开「偏好设置 → 软件更新 → 检查更新」。Mac 也可使用应用菜单中的「检查更新」。在偏好设置中取消勾选「自动检查 GitHub 正式版更新」即可关闭后台检查。
- **收到提醒**　可以查看版本号、更新说明和本机安装包大小。「稍后提醒」保留顶栏入口。「跳过此版本」只忽略这一个版本的自动提醒，手动检查仍能找到它。
- **一键更新**　先完成或取消传输，保存工作并确认临时连接可重新登录。点「一键更新」后下载本平台的安装包，下载期间可取消。程序会核对 GitHub 的文件摘要和发布清单 `SHA256SUMS.txt`，检查安装包身份，通过后替换程序并重启。保留已有的本地数据、偏好和记住的连接，不会修改云端文件。
- **无法自动安装时**　请从弹窗中的「查看发布页」手动下载。Windows 保留原 EXE 路径，文件名可能仍含旧版本号，请以偏好设置中的版本为准。Mac 请把应用拖到可写的「应用程序」目录后再运行。从 DMG 直接启动、程序目录只读或平台校验失败时无法原位更新。浏览器版和源码开发模式只提供手动检查和发布页入口。

[查看软件更新设置](docs/updates.png) · [了解更新请求与本地缓存](docs/privacy.md#对外通信)

### 大目录与递归搜索

- 列表和网格默认先展示所有文件夹，再展示文件。即使某个文件夹出现在服务端最后一页，也会排在文件前面。按名称、大小等字段升降序排列时，每页内的两个分组保持不变。
- 为找到后续页的文件夹，首屏可能需要列举整个目录，增加等待时间和列举请求费用。可以在搜索框右侧的“搜索范围”菜单关闭“跨页目录优先”，或在加载提示中选择“仅本页目录优先”。快速模式仍将本页的文件夹排在文件前面。切换模式会回到第一页。
- 在文件列表下方选择每页数量，使用“上一页”和“下一页”浏览。侧栏和复制、移动的目录选择器可点击“加载更多文件夹”，即使前几页只有普通文件，也能继续查找后续目录。
- 天翼云 OOS 的每页 1000 项会由多次最多 500 项的列举请求合并。遇到满页但没有可靠结束标记时会探测下一批。V1 优先使用服务端的 `NextMarker`，缺失时按 UTF-8 顺序同时考虑文件与子目录。V2 优先使用原始续传令牌。详见[天翼云列举对象接口](https://www.ctyun.cn/document/10026693/10027289)。
- 递归模式下搜索 `报表` 能找到 `子目录/报表.csv`，并保留对 `报表归档/一月.csv` 这类相对路径前缀的匹配。搜索 `子目录/报表` 直接用路径前缀请求服务端。搜索文件名前缀可能遍历当前目录下全部对象并产生列举请求费用，可点击“停止搜索”。这项操作仅读取列表。

### 对象头信息与元数据

右键单个文件或点行尾的“更多操作”，选择“HTTP 头与元数据”。也可打开“对象详情”，在“基本信息”和“HTTP 头与元数据”之间切换。界面参考 [S3 Browser 的 Headers 视图](https://s3browser.com/amazon-s3-http-headers.aspx)。

- “自定义元数据”展示服务端返回的字段名和值，包括 `x-amz-meta-`、`x-oss-meta-`、`x-cos-meta-`、`x-obs-meta-` 等前缀。空值单独标出。
- “HTTP 响应头”展示可用的对象属性，例如 `Content-Type`、`Content-Length`、`Cache-Control`、`Content-Disposition`、`Last-Modified`、`ETag`、存储类型、版本号和已返回的校验值。具体字段取决于服务商和权限。不会展示请求凭证、Cookie 等连接信息。
- 输入名称或值可筛选两组内容。点行尾图标复制原值，点“复制全部”或“复制结果”复制带字段名的内容。刷新按钮重新查询当前对象。

云端查询使用 [HEAD](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html) 或对应 SDK 的元数据接口，不下载对象内容，不写入对象、元数据或 ACL。列举目录时不会为每个文件单独查询属性。本地示例显示本机保存的对象属性。

[查看对象头信息示例](docs/object-headers.png)

### 修改对象内容类型

1. 在可写连接中右键单个文件，选择“修改内容类型”。“对象详情”的“基本信息”和“HTTP 头与元数据”也提供这个入口。
2. 核对对象路径和当前 `Content-Type`。可以使用扩展名推荐值、选择常用类型或手动填写，例如 `application/pdf`、`image/webp` 或 `text/plain; charset=utf-8`。推荐值仅根据文件名生成。对于 HTML、SVG 和脚本，请先确认文件来源可信。
3. 点击“保存内容类型”。保存前会重新读取属性，连接、对象版本或元数据已变化时需要刷新后再确认。保存后会回读核对结果。若看到警告，先核对最新属性和权限，再决定是否需要重试。

![选择或填写内容类型](docs/content-type.png)

修改不下载或重新上传文件正文，也不改变文件名。只读连接、文件夹和多选操作不提供此功能。

- [华为云 OBS](https://support.huaweicloud.com/api-obs/obs_04_0091.html) 使用元数据更新接口，并携带原自定义字段。本地工作区只更新对象记录。
- [阿里云 OSS](https://help.aliyun.com/zh/oss/developer-reference/copyobject)、[腾讯云 COS](https://cloud.tencent.com/document/product/436/10881)、[AWS S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CopyObject.html)、[天翼云 OOS](https://www.ctyun.cn/document/10026693/10027358)、京东云、MinIO 和其他 S3 兼容连接通过服务端同名复制更新。请求保留已读取的自定义元数据、缓存、内容编码、下载文件名和存储类型等属性。修改时间、ETag 或版本号可能改变，也可能产生复制和版本存储费用。
- 账号需要读取属性和写入对象的权限。使用复制接口时，除 MinIO 外还会读取原对象 ACL，并在同一次复制中保留原授权，可能需要额外的 ACL 权限。遇到无法保留的 ACL、加密设置、合规锁、缺失元数据或超过单次复制上限的对象时会停止。单次复制通常限制为 5 GiB，OSS 在同一桶内保留存储类型和加密方式时允许更大的对象。

### 文件浏览快捷键

| 操作 | macOS 桌面版 | Windows 桌面版 |
| --- | --- | --- |
| 打开或预览 | `⌘↓` | `Enter` |
| 返回上级目录 | `⌘↑` | `Backspace` |
| 编辑路径 / 全选本页 | `⌘L` / `⌘A` | `Ctrl + L` / `Ctrl + A` |
| 重命名 | `Return` | `F2` |
| 刷新列表 | `⌘R` | `F5` |
| 打开删除确认 | `⌘⌫` | `Delete` |
| 搜索 / 取消选择 | `/` / `Esc` | `/` / `Esc` |

浏览器可能保留部分系统快捷键。

## 自定义域名和签名地址

1. 进入云端存储桶，在顶部或桶操作菜单中选择 **自定义域名**。添加已绑定的可信域名，例如 `files.example.com`，选择默认项后保存。每个连接的每个桶可分别保存最多 20 个域名。地址可带端口，省略协议时使用 HTTPS。请不要填写路径、账号、查询参数或片段。
2. 域名直连一个桶时，文件地址形如 `https://files.example.com/images/a.png`。S3 兼容网关若要求在路径中指定桶，请勾选 **路径中包含桶名**，得到 `https://gateway.example.com/my-bucket/images/a.png`。此选项独立于管理连接的 Path Style。
3. 在文件行点击链接图标，或右键选择 **获取签名地址**，选择访问域名和有效期，点击 **生成链接**。应用使用所选域名和对象路径调用服务商 SDK 签名。切换域名或有效期后需要重新生成。持有者可在授权范围和有效期内读取文件，临时凭证可能先失效。请勿把链接或安全令牌发给不可信的接收方。
4. 使用 **访问地址** 可获取不带授权参数的链接，适合已允许访问的对象。若私有文件无法直接打开，可以改用签名地址，无需更改 ACL。随时可切换回 **默认服务域名**，也可移除自定义域名。移除配置不会撤销此前已发出的有效签名。

域名只保存在本机。记住密钥的桌面连接会把域名随连接一起加密保存，临时连接的配置只保留至会话结束。配置和生成链接不会探测自定义站点、上传验证文件、改动云端 DNS 或证书，也不会改变原连接的列表、传输、预览和 ACL 请求地址。点击 **打开链接** 才会让浏览器访问该 URL。

请预先配置域名绑定、解析和 HTTPS 证书。使用网关时请核对 Host、路径和签名查询参数能否按服务要求传递。独立的 CDN 鉴权和 CloudFront 签名需要单独配置。可参考[阿里云 OSS 自定义域名](https://help.aliyun.com/zh/oss/user-guide/access-buckets-via-custom-domain-names)、[腾讯云 COS 自定义源站域名](https://cloud.tencent.com/document/product/436/36638)、[华为云 OBS 域名](https://support.huaweicloud.com/intl/zh-cn/usermanual-obs/obs_03_0032.html)和 [AWS S3 虚拟托管](https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html)。

[查看域名设置](docs/custom-domains.png) · [查看访问地址](docs/object-links.png)

## 桶和对象的 ACL 管理

打开 **桶 ACL** 或 **对象 ACL** 会读取当前资源的访问控制列表及所有者。权限表参考 [S3 Browser 的权限编辑方式](https://s3browser.com/share-s3-bucket-edit-acls.php)，每个账号或用户组占一行。可以选择预设，也可以直接勾选多种权限。输入账号 ID 后点 **添加授权**，再勾选需要的权限。空行不会写入。所有者的完全控制权限必须保留。文件夹和多选不提供 ACL 操作。

| 服务 | 支持范围 |
| --- | --- |
| [阿里云 OSS 桶](https://help.aliyun.com/zh/oss/developer-reference/manage-the-acl-of-a-bucket-2)和[对象](https://help.aliyun.com/zh/oss/developer-reference/putobjectacl) | 私有、公共读、公共读写。对象还可选择 `default` 继承桶权限 |
| [腾讯云 COS](https://cloud.tencent.com/document/product/436/30752) | 预设和自定义授权。对象可恢复 `default`，不提供对象公共读写预设。指定账号时使用完整的 `qcs::cam::uin/主账号:uin/授权账号` |
| [华为云 OBS](https://support.huaweicloud.com/sdk-nodejs-devg-obs/obs_29_0306.html) | 预设和自定义授权。原生 OBS 协议可在桶授权上配置传递，也可在对象 ACL 中选择继承 |
| [AWS S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/acl-overview.html) | 支持 ACL 的通用桶可管理预设和自定义授权，账号使用规范用户 ID。检测到 Bucket owner enforced 时禁用编辑。不会代为启用 ACL 或关闭公共访问阻止 |
| 京东云、天翼云及其他 S3 兼容服务 | 使用 S3 的 Get/Put Bucket ACL 和 Get/Put Object ACL。支持范围取决于具体资源池、权限和网关实现 |
| [MinIO](https://docs.min.io/aistor/developers/s3-api-compatibility/) | 请在“桶策略 JSON”中管理桶策略。ACL 操作不会改写桶策略。本地示例不提供云端权限管理 |

**检查变更** 会显示目标、变更前后的权限和影响范围。切换到预设会替换原有授权列表，未列出的条目会被移除。公开写入等高风险授权需再输入完整桶名。只有点击 **确认修改** 后，应用才会重新读取 ACL、核对是否发生变化，并提交对应资源的 ACL 请求。提交后会回读结果，失败或不一致会提示核对。云端读写之间仍可能发生并发修改，请避免多人同时编辑同一资源。

只读连接不能保存 ACL，限定起始目录的连接不能修改整个桶的权限。ACL 操作不上传、复制或删除文件，也不会递归改写桶内对象的 ACL。桶权限会影响依赖它的对象。不同服务对桶级读取和对象读取的定义不同，最终权限还受身份授权、桶策略、对象所有权和阻止公共访问等设置影响。

### 用 JSON 编辑 ACL

打开权限窗口中的 **ACL JSON** 可查看、复制、粘贴、格式化和还原完整授权。也可以先在权限表中勾选权限，再切换到 JSON 查看对应格式。两种视图共用一次变更确认。请从当前资源读出的内容开始修改，保留原来的所有者和仍需生效的所有授权。

下面展示 [S3 桶 ACL](https://docs.aws.amazon.com/cli/latest/reference/s3api/put-bucket-acl.html) 和[对象 ACL](https://docs.aws.amazon.com/cli/latest/reference/s3api/put-object-acl.html) 使用的 `Owner` 与 `Grants` 结构。示例中的 ID 是占位符。

```json
{
  "Owner": { "ID": "OWNER_ID" },
  "Grants": [
    {
      "Grantee": { "Type": "CanonicalUser", "ID": "OWNER_ID" },
      "Permission": "FULL_CONTROL"
    },
    {
      "Grantee": { "Type": "CanonicalUser", "ID": "REVIEWER_ID" },
      "Permission": "READ_ACP"
    }
  ]
}
```

- `READ` 对应列举桶或读取对象，`WRITE` 只用于桶的自定义授权。`READ_ACP` 和 `WRITE_ACP` 控制读取、修改 ACL，`FULL_CONTROL` 表示完全控制。用户组使用 `Type: Group` 和服务对应的 `URI`。OBS 可通过布尔字段 `Delivered` 控制继承。
- 预设可写成 `{"ACL":"private"}`。阿里云 OSS 的 ACL 只接受支持的预设。ACL 编辑器会拒绝错误的所有者、重复字段、重复授权、不支持的组和权限。只读连接也可复制 JSON。

[查看对象权限表](docs/object-acl.png) · [查看桶权限表](docs/bucket-acl.png) · [查看 ACL JSON](docs/acl-json.png)

### 用 JSON 管理桶策略

包含 `Statement`、`Principal`、`Action`、`Resource` 等字段的文档，请在 **存储桶操作 → 桶策略 JSON** 中编辑。也可以从桶 ACL 窗口进入。入口参考 [S3 Browser 的桶策略编辑器](https://s3browser.com/working-with-amazon-s3-bucket-policies.aspx)。策略和 ACL 分别读取、确认及提交，不互相转换。

1. 先读取现有策略。未配置时可粘贴完整策略或插入空白模板。无法读取时不会按空策略处理。
2. 检查声明、授权范围和条件。**检查变更** 会显示待保存的完整 JSON。写入将替换整个桶策略，未保留的规则会失效。移除策略需单独点 **移除策略**，清空文本不会删除策略。
3. 输入完整桶名后确认。应用会在提交前重新读取以检测冲突，提交后回读验证。只读连接或限定起始目录的连接不可修改策略。若服务商不支持策略接口或拒绝访问，请在其控制台核对。

编辑器检查基本结构并提示宽泛授权，最终语法和权限效果取决于服务端。详见 [AWS S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketPolicy.html)、[阿里云 OSS](https://help.aliyun.com/zh/oss/user-guide/oss-bucket-policy/)、[腾讯云 COS](https://cloud.tencent.com/document/api/436/8282) 和[华为云 OBS](https://support.huaweicloud.com/perms-cfg-obs/obs_40_0041.html) 的策略说明。

[查看桶策略 JSON](docs/bucket-policy.png)

## 文件保护和使用边界

- **上传**默认拒绝覆盖同名文件。冲突项会出现在传输列表里。确认需要覆盖时，在上传窗口勾选“覆盖同名文件”。大于 8 MiB 的云端上传使用分片，瞬时失败的分片最多额外重试两次。取消时会尝试清理分片。退出应用后不保留传输队列，不支持跨重启续传。
- **复制**不会主动覆盖现有对象。同一连接同一桶中小于 1 GiB 的对象优先在服务端复制，其他情况经本机流式中转。跨桶传输保留内容和常用内容类型，目标使用其默认权限与存储配置。自定义元数据、标签、版本、存储类型、加密和 ACL 不保证继承。操作可能产生流量及请求费用。
- **移动和重命名**先复制、核对对象大小，再检查源与目标是否变化并清理源对象。任一复制失败都会保留源对象。操作没有跨对象事务，停止或清理失败时可能同时保留源和目标。请按结果提示核对。避免在多个客户端同时改写相同路径。
- **删除**先统计所选对象，确认后重新核对清单。批量执行时可以停止后续操作，已经完成的删除无法在本工具内撤销。工具管理当前可见版本，未提供历史版本、删除标记或未完成分片的管理界面。云端可能因历史版本或保留策略拒绝删桶。
- **预览**支持常见图片、音视频、PDF 和 UTF-8 文本。媒体上限为 24 MiB，实际可用格式取决于内置浏览器。文本最多预览 1 MiB，未截断且具有 ETag 的可写文本可以编辑。保存前会重新核验 ETag，写回可能重置对象元数据和权限。
- **规模与路径**每页最多 1,000 项，一次展开目录最多 10,000 个对象，包含目录标记。对象键需要使用相对路径，UTF-8 长度最多 1,024 字节，禁止控制字符、反斜杠和单独的 `.` 或 `..` 路径段。下载时不兼容 Windows 的文件名字符会被替换。如 ZIP 中多项映射为同一路径，请分批下载。

## 数据放在哪里

- macOS 桌面版默认将数据保存在 `~/Library/Application Support/CloudDock/storage`，Windows 版保存在 `%APPDATA%\CloudDock\storage`。本地对象及索引位于 `objects`，收藏、偏好和上次位置保存在 `preferences.json`。这些文件没有应用层加密。
- 访问密钥默认仅在本次服务运行期间使用。桌面版可选“在此设备上记住密钥”，通过 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) 加密连接配置并写入 `connections.json`。系统保护不可用时无法记住密钥。不要将凭证、临时链接、配置或数据目录提交到仓库。
- 仅本次会话的连接关闭后需要重新输入密钥。浏览器版的退出指停止本机服务进程，关闭标签页并不会停止该进程。浏览器版默认的本地文件目录为 `~/.clouddock/web`，偏好和路径收藏使用当前浏览器存储。
- 两种模式均只监听 `127.0.0.1`。桌面版另有随机会话校验。浏览器版面向可信的单用户本机，没有独立账号登录，请勿将端口暴露到网络或部署到共享主机。

## GitHub Actions 构建与发布

[工作流配置](.github/workflows/build.yml) 会在向 `main` 推送、向 `main` 发起或更新拉取请求、推送 `v*` 标签时运行。有仓库写入权限的人也可以在 Actions 页面使用 **Run workflow** 选择分支并手动构建。

工作流分别在 macOS 和 Windows 上安装锁定的依赖，检查类型，编译项目，运行后端与 MinIO 集成测试，打包后再测试浏览器和桌面应用。macOS 任务还会检查主程序和 Electron 框架是否同时包含 arm64、x86_64，验证签名、DMG 和 SHA-256 校验值。首次运行会从固定版本的 Go 模块编译 MinIO，后续构建可复用缓存。测试只使用本机临时服务，无需配置云账号或 GitHub Secrets。

各平台测试通过后，工作流将安装包、源码 ZIP 和校验清单上传到 Actions 的 **Artifacts**，保留 30 天。登录 GitHub 后，可从 [主分支构建](https://github.com/xiao8Git/oss-manager/actions/workflows/build.yml?query=branch%3Amain) 下载 `CloudDock-macos-universal` 或 `CloudDock-windows-x64`。

### 发布新版本

先在 `package.json` 和 `package-lock.json` 中同步版本号，将改动提交并推送到 `main`。确认要发布的提交后，推送相同版本的标签。例如，版本号为 `1.5.0` 时可以执行以下命令。

```sh
git tag -a v1.5.0 -m "本次更新说明"
git push origin v1.5.0
```

两个平台的构建和测试都成功后，[发布工作流](.github/workflows/release.yml) 会核对标签、提交和文件哈希，上传 DMG、EXE、一份源码 ZIP 和统一的 `SHA256SUMS.txt`。带注释的标签使用标签说明作为发布说明，轻量标签使用 GitHub 自动生成的说明。带预发布后缀的标签（如 `v1.2.0-rc.1`）会标记为预发布。已有的 Release 不会被覆盖。

如需复用已有构建，在 **Actions → Publish CloudDock → Run workflow** 选择 `main`，填写版本标签和构建页面网址中 `runs/` 后的数字 ID。该入口只接受本仓库 `main` 推送触发并已成功的 Build CloudDock 构建，要求标签指向该次构建的提交。默认勾选 `verify_only`，按标签对应提交的 `package.json` 验证历史安装包，不改动 Releases。仅在未启用 Windows 签名时，可取消勾选并使用与当前版本一致、尚未发布的标签正式发布。

### Windows 签名

按 [SignPath 配置指南](docs/windows-signing.md) 完成申请后，可在 **Build CloudDock** 的 `main` 分支勾选 `verify_windows`，从源码重新构建并试签，不发布版本。启用 `SIGNPATH_ENABLED=true` 后，推送版本标签会自动请求签名。维护者在 SignPath 人工批准后，工作流验证 EXE、更新校验值并继续 Mac 签名和发布。签名或验签失败会停止发布。

### 更新包约定

自动更新读取[最新正式版接口](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)，使用 `v主版本.次版本.修订号` 格式的标签。请保留现有发布流程生成的 `CloudDock-<版本>-win-x64.exe`、`CloudDock-<版本>-mac-universal.dmg` 和 `SHA256SUMS.txt`，并在发布说明中描述变化。校验清单必须对应最终签名后的文件。缺失文件、[GitHub SHA-256 摘要](https://docs.github.com/en/rest/releases/assets#get-a-release-asset)或校验清单时只显示发布页入口。

### Mac 签名和 Apple 公证

如果标签构建的两个平台都通过测试，只有 Mac 签名步骤失败，修复后可按[补发说明](docs/macos-signing.md#标签构建通过后签名失败)复用原始安装包。该操作会正式发布，原有标签保持不变。

按 [Mac 签名配置指南](docs/macos-signing.md) 在 GitHub 的 `macos-signing` 环境中添加 5 个密钥。发布时会给应用和 DMG 加上 Developer ID 签名，提交 DMG 进行 Apple 公证，附加公证票据并重新计算校验值。常规构建和 PR 的测试包始终使用临时签名。

未配置任何凭据时仍可发布临时签名版。配置不完整、签名或公证失败会阻止发布。建议配好后将环境变量 `MAC_SIGNING_REQUIRED` 设为 `true`，防止凭据全部缺失时误发临时签名版。

### 核对下载文件

下载同一版本的 `SHA256SUMS.txt`，将以下命令的结果与清单中的同名记录核对。

- macOS 终端执行 `shasum -a 256 CloudDock-*-mac-universal.dmg`。
- Windows PowerShell 执行 `Get-FileHash -Algorithm SHA256 .\CloudDock-*-win-x64.exe`。

## 从源码启动

建议在 macOS 或 Windows x64 使用 Node.js 24 和 npm，项目要求 Node.js 22.12 或更高版本。在项目根目录运行以下命令。

```sh
npm ci
npm run desktop
```

### 在 Mac 上打包

在已安装 Xcode 或 Command Line Tools 的 Mac 上运行。第一次打包会下载两个架构的 Electron 运行时。

```sh
npm ci
npm run package
```

生成的应用位于 `release/mac-universal/CloudDock.app`，可直接双击运行。安装镜像、源码包和校验文件位于 `release/`。单独运行 `npm run package:mac` 时会使用现有的 `dist`，修改代码后请先重新编译。

### 开发和测试命令

开发浏览器界面时运行 `npm run dev`，访问 [本机应用](http://127.0.0.1:5173)。如需运行构建后的浏览器版，先执行 `npm run build`，再执行 `npm start`。两个命令共用默认端口，请分别运行。可通过 `PORT` 和 `CLOUDDOCK_HOME` 环境变量更换浏览器版端口及数据目录。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | TypeScript 严格检查 |
| `npm run build` | 编译界面和 Node、Electron 入口到 `dist` |
| `npm test` | 数据操作、本机 HTTP、SDK 协议与可选的 MinIO 集成测试 |
| `npm run test:e2e` | 用已构建的界面执行 Playwright 浏览器和当前平台的桌面测试 |
| `npm run verify` | 构建并运行上述两组测试 |
| `npm run package` | 编译并打包当前平台的客户端，生成安装文件、解包目录、源码 ZIP 和 SHA-256 校验文件 |
| `npm run package:mac` | 在 macOS 使用现有的 `dist` 生成 Universal 应用和 DMG |
| `npm run package:win` | 使用现有的 `dist` 打包 Windows 版，供工作流在编译和测试后调用 |
| `npm run source` | 导出源码、依赖锁文件、说明、截图和测试到 ZIP，排除依赖目录、本机数据及可执行文件 |

### 测试环境

- 项目通过 `.npmrc` 跳过只作为 peer 引入的依赖，避免安装便携版用不到的 Squirrel 工具链。部分 npm 版本执行 `npm ls --all` 时会将 `electron-builder-squirrel-windows` 列为缺失。Windows 打包目标是 portable，构建和运行均不使用 Squirrel。
- 在 Windows 上运行测试和打包需要系统 .NET Framework 4.x 的 64 位 `csc.exe`，用于编译 `desktop/InstallWindows.cs`。启动器退出后，更新程序使用 [File.Replace](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.replace) 保留原版备份并完成替换。Mac 使用系统磁盘映像、代码签名工具和 `desktop/install-macos.sh`。平台安装测试使用临时程序和隔离目录。
- 浏览器测试默认查找 macOS 或 Windows 常规安装路径的 Chrome。找不到时，可运行 `npx playwright install chromium` 安装测试浏览器。
- 将 [MinIO 服务端](https://github.com/minio/minio/blob/master/README.md) 可执行文件放到 macOS 的 `.tools/minio` 或 Windows 的 `.tools/minio.exe`，也可以设置 `MINIO_EXE`。测试会用随机凭证和临时数据目录启动独立进程。未提供时只跳过依赖 MinIO 的用例。源码包和客户端都不包含 MinIO 服务端。
- 打包后，在 macOS 执行 `CLOUDDOCK_PACKAGED=1 npm run test:e2e` 测试通用版应用。Windows PowerShell 中先执行 `$env:CLOUDDOCK_PACKAGED='1'`，再运行 `npm run test:e2e` 测试 `release/win-unpacked/CloudDock.exe`，完成后运行 `Remove-Item Env:CLOUDDOCK_PACKAGED`。桌面测试使用独立数据目录，Mac 自动化测试使用 Chromium 模拟钥匙串。
- 自动化测试覆盖本机 MinIO、浏览器流程、macOS 和 Windows 桌面加密和重启恢复。自定义域名测试用只读代理转发签名 GET，核对内容和 ETag。ACL 测试用独立的本机 HTTP 服务检查 SDK 发出的请求、越界保护和变更确认，不使用生产凭证或真实云端数据。公有云实际权限、资源池兼容性和域名绑定仍需在对应环境验证。

### 项目结构

`src` 包含 React 界面、快捷键和传输列表。`shared` 包含服务商预设和共享类型。`server/providers` 是各云 SDK 和本地存储的适配层。`server` 处理连接、范围校验、对象操作和传输。`desktop` 负责桌面窗口、系统凭证保护和保存对话框。`assets` 与 `public` 包含图标和本地工作区初始数据。`tests` 包含自动化测试。

## 开源许可

CloudDock 的项目代码采用 [MIT 许可证](LICENSE)。使用、修改和分发时请保留版权声明及许可文本。随附的第三方组件各自遵循其原有许可。
