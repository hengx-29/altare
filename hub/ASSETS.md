# 地球背景素材

地表、云层和夜景采用 three.js 官方示例分发的地球纹理，保存到本仓库并从同源地址提供，页面运行时不访问外站。

| 本地文件 | 原始资源 |
| --- | --- |
| `earth-blue-marble.jpg`（2048 × 1024） | https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg |
| `earth-clouds.png`（1024 × 512，透明云层） | https://threejs.org/examples/textures/planets/earth_clouds_1024.png |
| `earth-nightlights.png`（2048 × 1024，城市夜景） | https://threejs.org/examples/textures/planets/earth_lights_2048.png |

下载后未修改图像。采用已选定的 C「深空冷蓝」方案：渲染时单独将海洋调为深蓝，保留陆地原色与冷色云层，增强蓝色大气边缘；初始视角以太平洋为主。球面投影、日照、云影、大气边缘及城市灯光由 `earth.js` 渲染；夜景和地表使用同一组球面坐标，仅在背光面显示灯光，云层遮挡部分亮度。不叠加极光、日出辉光或造成局部白斑的海面镜面反光。每四分钟自转一周，`earth-controls.js` 支持触摸或鼠标轨迹球拖动，松开后继续自转；不再显示暂停按钮。系统减少动态效果时停止自动旋转，但保留主动拖动。这里的图像是视觉背景，不用于精确地理展示。

手柄图标恢复为 `catalog.js` 中的冰蓝线条 SVG；无需额外字体或图标库。
