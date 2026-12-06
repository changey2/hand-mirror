@echo off
chcp 936 >nul
title HandMirror - 本地预览
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 goto NOPY

echo.
echo   灵巧手镜像 - 本地预览
echo   地址: http://127.0.0.1:8765/index.html
echo   关闭本窗口即停止服务
echo.

start /b python -m http.server 8765
timeout /t 2 >nul
start "" http://127.0.0.1:8765/index.html
echo.
echo   服务已启动. 若浏览器提示无法访问, 请手动打开上面的地址.
pause >nul
exit /b 0

:NOPY
echo.
echo   未找到 python 命令, 请先安装 Python 3 并勾选 Add to PATH.
echo   或改用: npx serve .
echo.
pause
exit /b 1
