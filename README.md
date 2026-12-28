# 菲林放映室（FeiLin-boxs）

菲林放映室（FeiLin Picture House）是一款基于 Electron + React 的桌面影视聚合播放器，并提供 Capacitor Android 版本。仓库与发布资产、应用内更新源均归属 `Aliter-factor/FeiLin-boxs`。

## 特性

- 多配置源管理、影视站点聚合搜索、分类浏览与跨源同名影片合并
- 自定义「菲林放映室」界面、原创放映员菲林 IP 与 Live2D 逐帧形象
- 播放器：倍速、长按快进、投屏、左侧悬浮锁、自动淡出、截屏保存到相册
- 离线缓存：HLS / MP4 缓存到本地，无网可播放
- 网络优化：请求去重、失败重试、IPv4 / IPv6 双栈探测与偏好切换
- 应用内更新：默认读取本仓库 GitHub Releases；也可以在设置中填写自定义 JSON 清单
- 手机端：低配/中配/高配分级、输入法弹出隐藏底栏、Android 原生插件桥接

## 目录结构

```
FeiLin-boxs/
├── app-source/        # Electron 主进程、preload、共享类型与移动端服务桥接（TypeScript）
├── feilin-studio/     # 桌面/移动端渲染层源码、菲林视觉资产、构建脚本
├── android/           # Capacitor Android 原生工程（含自定义原生插件）
├── scripts/           # 同步构建产物等辅助脚本
└── capacitor.config.json
```

## 本地构建

要求 Node.js 22+、JDK 17、Android SDK（构建 Android APK 时需要）。

```powershell
# 1) 安装依赖
cd app-source
npm install
cd ../feilin-studio
npm install
cd ..

# 2) 构建 Electron 主进程与桌面端渲染层（输出到 app-source/out）
npm run build:main
npm run build:renderer
npm run build:mobile

# 3) 同步移动端资源到 Android 工程
npm run sync:android

# 4) 构建 Android Release APK
cd android
.\gradlew assembleRelease
```

### Android 签名

仓库不包含签名证书与密码。请将本地 keystore 放到 `android/app/feilin-release.keystore`，并参考 `android/keystore.properties.example` 创建 `android/keystore.properties`（该文件已加入 `.gitignore`）：

```properties
storeFile=feilin-release.keystore
storePassword=你的证书密码
keyAlias=你的key别名
keyPassword=你的key密码
```

> 为避免老版本用户无法覆盖升级，Android `applicationId` 仍保留为 `com.tvbox.mobile`，对外显示名称、桌面与发布资产名称均为「菲林放映室 / FeiLin-Boxs」。

## 发布与 App 内更新

1. 修改 `feilin-studio/mobile/main.jsx`、`feilin-studio/build-mobile.mjs` 与 `android/app/build.gradle` 中的版本号；
2. 构建 APK，例如输出为 `FeiLin-Boxs-Android-v1.2.28.apk`；
3. 在 GitHub 仓库 `Aliter-factor/FeiLin-boxs` 创建 Release（tag 如 `v1.2.28`），上传 APK 资产；
4. App 启动会自动请求 Releases API 检查版本；也可以在设置 → 关于与角色 → 应用更新中填写自定义 JSON 清单地址（`version` / `apkUrl` / `notes` / `size` / `fallbackUrl`）。

## 来源与许可

本项目在 `hgtuj5688/tvbox-desktop`（MIT License）的后端采集服务与项目骨架基础上进行二次开发，界面、菲林角色 IP 与视觉资产、移动端外壳、Android 原生插件及大量服务层改造由本项目维护。原始版权声明与 MIT 许可保留在 [LICENSE](LICENSE) 中。

本项目不内置任何影视资源，仅提供聚合客户端能力；请遵守当地法律法规并尊重内容版权。