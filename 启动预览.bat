@echo off
chcp 936 >nul
title HandMirror - 本地预览
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 goto NOPY

set PORT=8792
echo.
echo   灵巧手镜像 - 本地预览
echo   地址: http://127.0.0.1:%PORT%/index.html
echo   关闭本窗口即停止服务
echo.

start /b python -m http.server %PORT%
timeout /t 2 >nul
start "" http://127.0.0.1:%PORT%/index.html
echo.
echo   服务已启动. 若浏览器提示无法访问, 请手动打开上面的地址.
echo   注意: 本地运行模型是秒开的, 线上首次需下载约 18 MB.
pause >nul
exit /b 0

:NOPY
echo.
echo   未找到 python 命令, 请先安装 Python 3 并勾选 Add to PATH.
echo   或改用: npx serve .
echo.
pause
exit /b 1
