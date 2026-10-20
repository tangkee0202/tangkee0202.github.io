---
title: "Windows 下使用 Docker 运行 FAST-LIO2 与 FAST-LIVO2：三套数据集操作指南"
description: "记录 WSL 2 与 Docker 环境下两套算法的容器启动、三个数据集回放、RViz 可视化及伪彩色与 RGB 点云的区别。"
pubDatetime: 2026-10-20T00:00:00+08:00
tags:
  - docker
  - ros
  - slam
  - fast-lio2
  - fast-livo2
draft: false
---

适用环境：Windows、WSL 2 Ubuntu、Docker Desktop 和 WSLg。本文按本机已经创建的容器、目录和脚本整理，不需要重新下载镜像或重新创建容器。

## Table of contents

## 1. 两套环境有什么不同

| 对比项           | FAST-LIO2                           | FAST-LIVO2                         |
| ---------------- | ----------------------------------- | ---------------------------------- |
| 算法输入         | 激光雷达＋IMU                       | 激光雷达＋IMU＋相机                |
| 本机镜像         | `kenny0407/marslab_fastlio2:latest` | `pcl5pcl5/fast_livo2:v2`           |
| 运行容器         | `fastlio2_gui`                      | `fastlivo2_gui`                    |
| ROS              | ROS 1 Noetic                        | ROS 1 Noetic                       |
| 建图脚本         | `/scripts/start_rviz.sh`            | `/scripts/fastlivo2/start_rviz.sh` |
| 回放脚本         | `/scripts/play_data.sh`             | `/scripts/fastlivo2/play_data.sh`  |
| 点云颜色         | 按雷达反射强度映射的伪彩色          | 利用相机图像生成的 RGB 颜色        |
| RViz 颜色配置    | `Intensity`                         | `RGB8`                             |
| 是否使用相机标定 | 不使用相机标定                      | 使用对应数据集的相机内外参         |
| 切换数据时       | 重启建图，再选择新数据回放          | 建图和回放都必须选择同一个新数据集 |

FAST-LIO2 的官方仓库仍叫 `FAST_LIO`，包名仍是 `fast_lio`。FAST-LIVO2 多一个代表视觉的 `V`，ROS 包名为 `fast_livo`。

FAST-LIVO2 镜像是第三方社区镜像。当前两个容器使用独立的 ROS 环境，可以分别运行，也可以同时运行。

> 最早创建的 `fastlio2` 容器仍可保留，但它没有配置本次使用的图形挂载。本文使用的是 `fastlio2_gui` 和 `fastlivo2_gui`。

## 2. 先认识终端位置和挂载目录

### 三种终端位置

| 位置               | 提示符示意                        | 可以执行什么                                    |
| ------------------ | --------------------------------- | ----------------------------------------------- |
| Windows PowerShell | `PS C:\Users\admin>` 或主题提示符 | 输入 `wsl` 进入 Ubuntu                          |
| WSL Ubuntu         | `tangkee@DESKTOP-9C7PF3B:...$`    | `docker start`、`docker exec` 等容器管理命令    |
| FAST-LIO2 容器     | `mars_ugv@...:/$`                 | FAST-LIO2 的 `/scripts/...` 启动命令            |
| FAST-LIVO2 容器    | `root@...:/#`                     | FAST-LIVO2 的 `/scripts/fastlivo2/...` 启动命令 |

本指南按“先进入容器，再运行脚本”的方式操作。不要在容器内执行 `wsl` 或本指南中的 `docker exec` 命令。

### 已挂载的目录

| Windows 目录                      | FAST-LIO2 容器内     | FAST-LIVO2 容器内    |
| --------------------------------- | -------------------- | -------------------- |
| `D:\dockerdata\dataest`           | `/data`              | `/datasets`          |
| `D:\dockerdata\scripts`           | `/scripts`           | `/scripts`           |
| `D:\dockerdata\scripts\fastlivo2` | `/scripts/fastlivo2` | `/scripts/fastlivo2` |

两个图形容器的数据目录以只读方式挂载；脚本目录可读写。在 Windows 修改脚本后，容器里可以直接看到，无需再次复制。

FAST-LIVO2 容器内部另有 `/data/fast_livo2`，它是指向 `/home/data/fast_livo2` 的源码目录链接，用来匹配镜像的编译路径，**不是数据集目录**。这个链接已在当前容器中修复，普通停止、重启不会丢失；删除并重建容器后需要重新配置。

## 3. 每次使用前的准备

1. 打开 Windows 的 **Docker Desktop**，等待显示 **Engine running**。
2. 打开 Windows Terminal 或 PowerShell，执行：

   ```powershell
   wsl
   ```

3. 进入 Ubuntu 后，可以查看容器状态：

   ```bash
   docker ps -a
   ```

后面的 `docker start` 和 `docker exec` 都在 WSL Ubuntu 中执行。

## 4. 运行 FAST-LIO2

### 4.1 终端 A：启动容器、进入容器、启动建图与 RViz

在 WSL Ubuntu 中执行：

```bash
docker start fastlio2_gui
docker exec -it fastlio2_gui bash
```

进入容器后执行：

```bash
bash /scripts/start_rviz.sh
```

保持终端 A 运行，等待 RViz 打开。还没有回放数据时，窗口空白或提示 `camera_init` 不存在，可能只是正在等待数据。

三个数据集使用同一条 FAST-LIO2 建图命令；这个脚本不需要数据集名称。

### 4.2 终端 B：进入同一个容器、回放一个数据集

新开一个 PowerShell 或 Windows Terminal 标签页，执行：

```powershell
wsl
```

在新开的 WSL Ubuntu 中执行：

```bash
docker exec -it fastlio2_gui bash
```

进入容器后，根据需要选择下面**一条**命令。

**Bright_Screen_Wall：**

```bash
bash /scripts/play_data.sh Bright_Screen_Wall 0.5
```

**CBD_Building_01：**

```bash
bash /scripts/play_data.sh CBD_Building_01 0.5
```

**HKU_Centennial_Garden_01：**

```bash
bash /scripts/play_data.sh HKU_Centennial_Garden_01 0.5
```

回放脚本发送 `/livox/lidar`、`/livox/imu` 和模拟时钟，不发送相机图像。RViz 中会显示点云和轨迹，点云颜色表示雷达反射强度，不代表物体本来的颜色。

## 5. 运行 FAST-LIVO2

### 5.1 终端 C：启动容器并进入

在 WSL Ubuntu 中执行：

```bash
docker start fastlivo2_gui
docker exec -it fastlivo2_gui bash
```

### 5.2 在终端 C 中，按数据集启动建图与 RViz

进入容器后，根据需要选择下面**一条**命令。

**Bright_Screen_Wall：**

```bash
bash /scripts/fastlivo2/start_rviz.sh Bright_Screen_Wall
```

**CBD_Building_01：**

```bash
bash /scripts/fastlivo2/start_rviz.sh CBD_Building_01
```

**HKU_Centennial_Garden_01：**

```bash
bash /scripts/fastlivo2/start_rviz.sh HKU_Centennial_Garden_01
```

保持终端 C 运行。脚本会从数据集的 `calibration.yaml` 中选择对应的相机标定段，生成配置，并启动 FAST-LIVO2 和 RViz。

### 5.3 终端 D：进入同一个容器并回放对应数据

新开一个 PowerShell 或 Windows Terminal 标签页，执行：

```powershell
wsl
```

在 WSL Ubuntu 中执行：

```bash
docker exec -it fastlivo2_gui bash
```

进入容器后，执行与终端 C **同名数据集**的回放命令。

**Bright_Screen_Wall：**

```bash
bash /scripts/fastlivo2/play_data.sh Bright_Screen_Wall 0.5
```

**CBD_Building_01：**

```bash
bash /scripts/fastlivo2/play_data.sh CBD_Building_01 0.5
```

**HKU_Centennial_Garden_01：**

```bash
bash /scripts/fastlivo2/play_data.sh HKU_Centennial_Garden_01 0.5
```

FAST-LIVO2 会同时使用雷达、IMU 和相机图像。RViz 配置为 RGB 颜色，并提供相机图像显示。

| 数据集                   | 图像话题                        | 本次脚本的处理方式                             |
| ------------------------ | ------------------------------- | ---------------------------------------------- |
| Bright_Screen_Wall       | `/left_camera/image/compressed` | 启动图像解压节点，转为原始图像供算法使用       |
| CBD_Building_01          | `/left_camera/image`            | 直接使用原始图像                               |
| HKU_Centennial_Garden_01 | `/left_camera/image`            | 直接使用原始图像，并选择花园数据对应的相机标定 |

> FAST-LIVO2 的两个脚本必须选择同一个数据集，不能用 Bright_Screen_Wall 的建图配置回放花园数据。脚本会检查名称是否一致。

## 6. 同时运行两套算法进行对比

可以在 WSL Ubuntu 中一次启动两个容器：

```bash
docker start fastlio2_gui fastlivo2_gui
```

然后按前面的步骤使用四个终端：

| 终端 | 进入的容器      | 运行任务                |
| ---- | --------------- | ----------------------- |
| A    | `fastlio2_gui`  | FAST-LIO2 建图＋RViz    |
| B    | `fastlio2_gui`  | 雷达＋IMU 数据回放      |
| C    | `fastlivo2_gui` | FAST-LIVO2 建图＋RViz   |
| D    | `fastlivo2_gui` | 雷达＋IMU＋相机数据回放 |

每个容器都需要自己的数据回放进程；在一个容器内回放，不会自动给另一个容器提供数据。

建议先分别运行成功，再同时运行。同一数据集、相同回放倍率有助于观察差别，但两个手动启动的回放进度不一定严格同步。两套算法和两个 RViz 会共同占用 CPU、内存；当前图形配置使用软件 OpenGL，卡顿时可降低回放倍率或分开运行。

## 7. 回放速度、停止、重播和退出

### 回放速度

回放命令末尾的数字是倍率：`0.5` 为半速，`1` 为原速，`0.25` 为四分之一速度。

| 数据集                   | 数据时长 | 半速回放耗时，约 |
| ------------------------ | -------- | ---------------- |
| Bright_Screen_Wall       | 66.7 秒  | 2 分 13 秒       |
| CBD_Building_01          | 118.6 秒 | 3 分 57 秒       |
| HKU_Centennial_Garden_01 | 92.2 秒  | 3 分 4 秒        |

实际耗时还包括启动等待时间，也可能受到磁盘和处理速度影响。

### 切换数据或重新播放

每次重播或切换数据，都执行下面的顺序，避免沿用上一段数据的状态：

1. 在对应的回放终端按 **Ctrl+C**，停止回放；如果已经播完，则不需要再次停止。
2. 在对应的建图终端按 **Ctrl+C**，停止建图和 RViz。
3. 重新运行建图命令。FAST-LIVO2 要选择本次数据集名称。
4. 再运行对应数据集的回放命令。

每次只在同一个容器里回放一个数据集，不要让两条回放命令同时发布到同一套算法。

### 退出和停止容器

先停止建图与回放，再在容器终端输入：

```bash
exit
```

`docker exec` 打开的终端退出后，容器可能仍在后台运行。需要彻底停止时，在 WSL Ubuntu 中执行：

```bash
docker stop fastlio2_gui fastlivo2_gui
```

下次使用只需要重新执行 `docker start` 和 `docker exec`，不用重复 `docker pull` 或 `docker run`。

## 8. 本机已知情况与排查

| 现象                                                                   | 含义或处理方式                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `container ... is not running`                                         | 在 WSL 中先执行 `docker start 对应容器名`                                                        |
| 容器内找不到 `/mnt/d/...`                                              | `/mnt/d/...` 是 WSL 路径；进入容器后使用 `/scripts`、`/data` 或 `/datasets`                      |
| FAST-LIVO2 提示数据集不一致                                            | 停止建图和回放，两个脚本选择同一个数据集后重启                                                   |
| FAST-LIO2 开始时偶尔 `No point, skip this scan!`                       | 当前帧没有足够有效点，可能出现在初始化附近；持续出现则需要检查                                   |
| FAST-LIO2 的 Bright_Screen_Wall 出现两次 `imu loop back, clear buffer` | 本机原始 bag 中发现两次约 0.505 和 0.405 毫秒的 IMU 时间戳倒退；算法清空缓冲区，可能影响局部估计 |
| RViz 的颜色像彩虹                                                      | FAST-LIO2 按强度显示是预期行为；FAST-LIVO2 应查看 `/cloud_registered` 并使用 `RGB8`              |
| FAST-LIVO2 颜色明显错位                                                | 需继续检查相机标定、图像时间偏移与同步，不能只修改 RViz 颜色选项                                 |

当前脚本默认不自动保存 PCD 或图像。RViz 点云显示保留约 120 秒模拟时间，不等于已导出完整地图。

FAST-LIVO2 的相机时间偏移沿用镜像 Avia 示例的 `0.1` 秒，数据集标定文件没有提供用于替换的序列专属时间偏移；这个数值尚未重新估计。

### 验证状态

- FAST-LIO2 已在本机启动并显示点云。
- FAST-LIVO2 的包路径已修复，动态库检查未发现 `not found`。
- FAST-LIVO2 脚本已检查 Python、XML 语法及标定段选择；Bash 和 YAML 会在启动时继续检查。当前聊天尚未收到其实际彩色建图成功的运行结果。

## 9. 项目与镜像来源

- [FAST-LIO / FAST-LIO2 官方仓库](https://github.com/hku-mars/FAST_LIO)
- [FAST-LIVO2 官方仓库](https://github.com/hku-mars/FAST-LIVO2)
- [本次使用的 FAST-LIVO2 社区镜像说明](https://hub.docker.com/r/pcl5pcl5/fast_livo2)

整理日期：2026-10-20。
